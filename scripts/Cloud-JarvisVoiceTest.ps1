param(
    [Parameter(Mandatory)]
    [ValidateSet('D1', 'Publish')]
    [string]$Step,
    [switch]$Approved
)

$ErrorActionPreference = 'Stop'
if ($Step -eq 'Publish' -and -not $Approved) {
    throw 'Publicering av testprojektet kraver separat godkannande. Anvand -Approved endast efter godkannande.'
}

$kit = Join-Path (Split-Path -Parent $PSScriptRoot) 'obj\jarvis-voice-test'
$manifest = Get-Content -LiteralPath (Join-Path $kit 'test.json') -Raw | ConvertFrom-Json
$name = $manifest.PagesName
if ($name -cnotmatch '^fuel-voice-test-[a-f0-9]{12}$' -or
    $manifest.DatabaseName -cne ($name + '-db') -or
    $manifest.Origin -cne ('https://' + $name + '.pages.dev')) {
    throw 'Ogiltigt manifest for det isolerade rosttestet.'
}
$databaseName = $manifest.DatabaseName
$configFile = Join-Path $kit 'wrangler.json'
$readyFile = Join-Path $kit 'd1-ready.txt'
$pagesFile = Join-Path $kit 'pages-created.txt'
$seedFile = Join-Path $kit 'seed.sql'
if (-not (Test-Path -LiteralPath $seedFile)) { throw 'Kor Prepare-JarvisVoiceTest.ps1 -Step Keys forst.' }

function Invoke-TestWrangler {
    & npx.cmd --yes wrangler@4.169.0 @args
    if ($LASTEXITCODE -ne 0) { throw "Wrangler misslyckades ($LASTEXITCODE). Kontrollera utdata innan nytt forsok." }
}

function Find-TestDatabase {
    $json = Invoke-TestWrangler d1 list --json | Out-String
    return @((ConvertFrom-Json -InputObject $json) | Where-Object { $_.name -ceq $databaseName })
}

Push-Location -LiteralPath $kit
try {
    $database = @(Find-TestDatabase)
    if ($Step -eq 'D1') {
        if ($database.Count -or (Test-Path -LiteralPath $configFile)) {
            throw 'D1-namnet eller konfigurationen finns redan. Steget far bara initialisera en ny databas.'
        }
        Invoke-TestWrangler d1 create $databaseName --update-config=false
        $database = @(Find-TestDatabase)
        if ($database.Count -ne 1 -or $database[0].uuid -notmatch '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$') {
            throw 'Kunde inte verifiera UUID for den nyskapade testdatabasen.'
        }
        $id = $database[0].uuid
        $config = [ordered]@{
            name = $name
            pages_build_output_dir = './publish/wwwroot'
            compatibility_date = '2025-03-01'
            d1_databases = @(@{ binding = 'DB'; database_name = $databaseName; database_id = $id })
        }
        $config | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $configFile -Encoding ascii
        Invoke-TestWrangler d1 execute DB --remote --file $seedFile
        Set-Content -LiteralPath $readyFile -Value $id -Encoding ascii
        Write-Output "Syntetisk D1-fixture installerad i $databaseName ($id)."
        return
    }

    if (-not (Test-Path -LiteralPath $readyFile) -or $database.Count -ne 1) {
        throw 'Testdatabasen har inte verifierats. Kor D1-steget forst.'
    }
    $id = (Get-Content -LiteralPath $readyFile -Raw).Trim()
    $config = Get-Content -LiteralPath $configFile -Raw | ConvertFrom-Json
    if ($id -ne $database[0].uuid -or $config.name -cne $name -or
        $config.pages_build_output_dir -cne './publish/wwwroot' -or $config.env -or
        @($config.d1_databases).Count -ne 1 -or $config.d1_databases[0].binding -cne 'DB' -or
        $config.d1_databases[0].database_name -cne $databaseName -or $config.d1_databases[0].database_id -ne $id) {
        throw 'Pages-konfigurationen matchar inte den isolerade D1-databasen.'
    }
    $json = Invoke-TestWrangler pages project list --json | Out-String
    $project = @((ConvertFrom-Json -InputObject $json) | Where-Object { $_.'Project Name' -ceq $name })
    if (-not $project.Count) {
        Invoke-TestWrangler pages project create $name --production-branch voice-test
        Set-Content -LiteralPath $pagesFile -Value $id -Encoding ascii
    } elseif ($project.Count -ne 1 -or -not (Test-Path -LiteralPath $pagesFile) -or
        (Get-Content -LiteralPath $pagesFile -Raw).Trim() -ne $id -or
        $project[0].'Git Provider' -cne 'No') {
        throw 'Befintligt Pages-projekt skapades inte av detta testpaket. Publicering avbruten.'
    }
    Invoke-TestWrangler pages deploy '.\publish\wwwroot' --project-name $name --branch voice-test
    Write-Output "Testorigin: $($manifest.Origin)"
} finally {
    Pop-Location
}
