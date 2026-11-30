param(
    [Parameter(Mandatory)]
    [string]$MemberName,
    [string]$GroupName,
    [ValidateSet('Lookup', 'Create', 'Revoke')]
    [string]$Step = 'Lookup',
    [switch]$Approved
)

# Creates JARVIS read and write keys for one existing FuelTracker member.
# The keys are only stored with DPAPI for the current Windows user.
# Only SHA-256 hashes are sent to the production database.
# The keys never expire. Use -Step Revoke to stop them.

$ErrorActionPreference = 'Stop'
$database = 'fueltracker-db'
# ExpiresAt is NOT NULL, so a date that is never reached means "no expiry".
$neverExpires = '9999-12-31T23:59:59.999Z'
$keyDir = Join-Path $env:LOCALAPPDATA 'JARVIS'
$readFile = Join-Path $keyDir 'fueltracker-read-token.xml'
$writeFile = Join-Path $keyDir 'fueltracker-write-token.xml'

function Invoke-ProductionSql([string]$Sql) {
    $output = & npx.cmd --yes wrangler@4.169.0 d1 execute $database --remote --json --yes --command $Sql | Out-String
    if ($LASTEXITCODE -ne 0) { throw "Wrangler misslyckades ($LASTEXITCODE)." }
    return (ConvertFrom-Json -InputObject $output)[0]
}

function Get-SqlText([string]$Value) {
    return "'" + $Value.Replace("'", "''") + "'"
}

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

function Find-Member {
    $sql = "SELECT Members.Id AS MemberId, Members.GroupId AS GroupId, Groups.Name AS GroupName, " +
        "(SELECT COUNT(*) FROM FuelEntries WHERE FuelEntries.MemberId = Members.Id) AS Entries " +
        "FROM Members JOIN Groups ON Groups.Id = Members.GroupId " +
        "WHERE Members.Name = $(Get-SqlText $MemberName)"
    if ($GroupName) { $sql += " AND Groups.Name = $(Get-SqlText $GroupName)" }
    return @((Invoke-ProductionSql $sql).results)
}

$members = @(Find-Member)
if ($Step -eq 'Lookup') {
    Write-Output "Traffar for medlemmen: $($members.Count)"
    $members | ForEach-Object { Write-Output "Grupp: $($_.GroupName), egna tankningar: $($_.Entries)" }
    if ($members.Count -ne 1) { Write-Output 'Exakt en traff kravs. Ange -GroupName vid behov.' }
    return
}

if (-not $Approved) { throw "Steget $Step paverkar produktion och kraver -Approved efter godkannande." }
if ($members.Count -ne 1) { throw "Exakt en medlem kravs, hittade $($members.Count)." }
$member = $members[0]

if ($Step -eq 'Revoke') {
    $now = [DateTime]::UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", [Globalization.CultureInfo]::InvariantCulture)
    $result = Invoke-ProductionSql ("UPDATE JarvisFuelCredentials SET RevokedAt = '$now' " +
        "WHERE MemberId = $(Get-SqlText $member.MemberId) AND RevokedAt IS NULL")
    Write-Output "Aterkallade nycklar: $($result.meta.changes)"
    return
}

if ((Test-Path -LiteralPath $readFile) -or (Test-Path -LiteralPath $writeFile)) {
    throw 'JARVIS har redan FuelTracker-nycklar. Aterkalla och flytta de gamla filerna forst.'
}

$read = New-Token
$write = New-Token
$secureRead = ConvertTo-SecureString -String $read -AsPlainText -Force
$secureWrite = ConvertTo-SecureString -String $write -AsPlainText -Force
# Fail before touching production if current-user DPAPI is unavailable.
$null = ConvertFrom-SecureString -SecureString $secureRead

$expires = $neverExpires
$memberId = Get-SqlText $member.MemberId
$groupId = Get-SqlText $member.GroupId
$sql = "INSERT INTO JarvisFuelCredentials (TokenHash, MemberId, GroupId, Scope, ExpiresAt) VALUES " +
    "('$(Get-TokenHash $read)', $memberId, $groupId, 'read', '$expires'), " +
    "('$(Get-TokenHash $write)', $memberId, $groupId, 'write', '$expires')"
$result = Invoke-ProductionSql $sql
if ($result.meta.changes -ne 2) { throw "Ovantat antal nya nyckelrader: $($result.meta.changes)." }

New-Item -ItemType Directory -Force -Path $keyDir | Out-Null
Export-Clixml -InputObject $secureRead -LiteralPath $readFile
Export-Clixml -InputObject $secureWrite -LiteralPath $writeFile
Write-Output "Las- och skrivnyckel ar registrerade for gruppen $($member.GroupName)."
Write-Output "Nycklarna ar DPAPI-skyddade i $keyDir, saknar utgangsdatum och kan aterkallas med -Step Revoke."
