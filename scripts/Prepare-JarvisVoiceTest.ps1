param(
    [ValidateSet('Bundle', 'Keys')]
    [string]$Step = 'Bundle'
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $PSScriptRoot
$kit = Join-Path $repo 'obj\jarvis-voice-test'
$manifestFile = Join-Path $kit 'test.json'
$keyDir = Join-Path $kit 'keys'
$seedFile = Join-Path $kit 'seed.sql'

function Get-TokenHash([string]$Token) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $digest = $sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($Token))
        return [BitConverter]::ToString($digest).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function New-Token {
    $bytes = New-Object byte[] 32
    $generator = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try {
        $generator.GetBytes($bytes)
        return [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
    } finally {
        $generator.Dispose()
    }
}

if ($Step -eq 'Bundle') {
    if (Test-Path -LiteralPath $manifestFile) {
        Write-Output "Testpaketet finns redan i $kit"
        return
    }
    New-Item -ItemType Directory -Force -Path $kit | Out-Null
    $publish = Join-Path $kit 'publish'
    dotnet publish (Join-Path $repo 'FuelTracker.csproj') --no-restore -c Debug -o $publish
    if ($LASTEXITCODE -ne 0) { throw 'Det lokala Blazor-bygget misslyckades. Kor dotnet restore vid behov.' }
    if (-not (Test-Path -LiteralPath (Join-Path $publish 'wwwroot\index.html'))) {
        throw 'Blazor-bygget saknar index.html.'
    }
    $functionDir = Join-Path $kit 'functions'
    New-Item -ItemType Directory -Force -Path $functionDir | Out-Null
    Get-ChildItem -LiteralPath (Join-Path $repo 'functions') |
        Copy-Item -Destination $functionDir -Recurse -Force
    $name = 'fuel-voice-test-' + [guid]::NewGuid().ToString('N').Substring(0, 12)
    $manifest = [ordered]@{
        PagesName = $name
        DatabaseName = $name + '-db'
        Origin = 'https://' + $name + '.pages.dev'
    }
    $manifest | ConvertTo-Json | Set-Content -LiteralPath $manifestFile -Encoding ascii
    Write-Output "Testpaket: $kit"
    Write-Output "Separat Pages-projekt: $name"
    return
}

if (-not (Test-Path -LiteralPath $manifestFile)) { throw 'Kor Bundle-steget forst.' }
if ((Test-Path -LiteralPath $seedFile) -or (Test-Path -LiteralPath $keyDir)) {
    throw 'Testnycklar eller seed finns redan. Ateranvand samma testpaket.'
}

$read = New-Token
$write = New-Token
$secureRead = ConvertTo-SecureString -String $read -AsPlainText -Force
$secureWrite = ConvertTo-SecureString -String $write -AsPlainText -Force
# Fail before making files if current-user DPAPI is unavailable.
$null = ConvertFrom-SecureString -SecureString $secureRead

$now = [DateTime]::UtcNow
$format = "yyyy-MM-dd'T'HH:mm:ss.fff'Z'"
$invariant = [Globalization.CultureInfo]::InvariantCulture
$today = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId($now, 'W. Europe Standard Time')
$joinCode = (Get-Random -Minimum 0 -Maximum 1000000).ToString('D6', $invariant)
$template = [IO.File]::ReadAllText((Join-Path $repo 'tests\fixtures\jarvis-voice-test.sql'))
$sql = $template.Replace('__JOIN__', $joinCode).Replace('__NOW__', $now.ToString($format, $invariant))
$sql = $sql.Replace('__DATE__', $today.ToString('yyyy-MM-dd', $invariant))
$sql = $sql.Replace('__EARLIER__', $now.AddSeconds(-1).ToString($format, $invariant))
$sql = $sql.Replace('__MEMBER_HASH__', (Get-TokenHash (New-Token)))
$migration = [IO.File]::ReadAllText((Join-Path $repo 'migrations\0001_jarvis_fuel.sql'))
$expires = $now.AddDays(7).ToString($format, $invariant)
$readHash = Get-TokenHash $read
$writeHash = Get-TokenHash $write
$credentials = @"
INSERT INTO JarvisFuelCredentials (TokenHash, MemberId, GroupId, Scope, ExpiresAt) VALUES
('$readHash', '354240f5-3bf8-40f6-86cf-9356e47379f6', '9b431496-95a7-4c30-83c2-f3426cba2806', 'read', '$expires'),
('$writeHash', '354240f5-3bf8-40f6-86cf-9356e47379f6', '9b431496-95a7-4c30-83c2-f3426cba2806', 'write', '$expires');
"@
New-Item -ItemType Directory -Path $keyDir | Out-Null
Export-Clixml -InputObject $secureRead -LiteralPath (Join-Path $keyDir 'fueltracker-read-token.xml')
Export-Clixml -InputObject $secureWrite -LiteralPath (Join-Path $keyDir 'fueltracker-write-token.xml')
[IO.File]::WriteAllText($seedFile, ($sql, $migration, $credentials -join [Environment]::NewLine))
Set-Content -LiteralPath (Join-Path $kit 'join-code.txt') -Value $joinCode -Encoding ascii
Write-Output "Testnycklar och D1-fixture ar klara i $kit"
Write-Output "Giltiga till $expires. Gruppkoden finns i join-code.txt."
