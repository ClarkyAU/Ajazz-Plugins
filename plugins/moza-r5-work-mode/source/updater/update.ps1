# Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
#
# Updates one plugin. Started by update.js from a copy in a temporary folder that
# also holds the downloaded update.zip and job.json (which plugin, which version).
#   -Step Unpack    unpacks update.zip and checks it is that plugin and version
#   -Step Start     starts the next step in its own hidden window and returns
#   -Step Install   runs the new version's install.ps1; restores the old version
#                   and restarts the Stream Dock software if that fails
param([Parameter(Mandatory = $true)][ValidateSet('Unpack', 'Start', 'Install')][string]$Step)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$work = $PSScriptRoot
$package = Join-Path $work 'new'   # the unpacked zip: install.ps1 and the plugin folder
$job = Get-Content -LiteralPath (Join-Path $work 'job.json') -Raw -Encoding UTF8 | ConvertFrom-Json

function Test-Plugin($dir) {
    foreach ($f in $job.needs) { if (-not (Test-Path -LiteralPath (Join-Path $dir $f))) { return $false } }
    try { $v = [string](Get-Content -LiteralPath (Join-Path $dir $job.versionFile) -Raw -Encoding UTF8 | ConvertFrom-Json).Version } catch { return $false }
    return $v -eq $job.version
}
# robocopy, because it copes with paths over 260 characters and leaves unchanged files alone.
function Copy-Tree($from, $to) {
    $null = & "$env:SystemRoot\System32\robocopy.exe" $from $to /E /R:3 /W:1 /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw "Could not copy $from (robocopy code $LASTEXITCODE)." }
}

if ($Step -eq 'Unpack') {
    try {
        Expand-Archive -LiteralPath (Join-Path $work 'update.zip') -DestinationPath $package -Force
        if (-not (Test-Path -LiteralPath (Join-Path $package 'install.ps1')) -or -not (Test-Plugin (Join-Path $package $job.folder))) { throw "the download is not a complete version $($job.version)" }
        exit 0
    }
    catch { Write-Output $_.Exception.Message; exit 1 }
}

if ($Step -eq 'Start') {
    try {
        $line = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Step Install' -f $PSCommandPath
        Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList $line -WorkingDirectory ([System.IO.Path]::GetTempPath()) -WindowStyle Hidden
        exit 0
    }
    catch { Write-Output $_.Exception.Message; exit 1 }
}

# --- Install -----------------------------------------------------------------
$dest = Join-Path $job.pluginsDir $job.folder
$backup = Join-Path $work 'backup'
$resultFile = Join-Path $dest $job.result
$appFilter = { $_.Path -and $_.ProcessName -match '^Stream ?Dock( |$)' }
$ok = $false
$message = ''
$backedUp = $false
$appExe = $null

try {
    $app = Get-Process -ErrorAction SilentlyContinue | Where-Object $appFilter | Select-Object -First 1
    if ($app) { $appExe = $app.Path }
    Remove-Item -LiteralPath $resultFile -Force -ErrorAction SilentlyContinue
    Copy-Tree $dest $backup
    $backedUp = $true
    $installArgs = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $package 'install.ps1'), '-PluginsDir', $job.pluginsDir)
    if ($job.noRestart) { $installArgs += '-NoRestart' }
    $ErrorActionPreference = 'Continue'   # text on stderr is not a failure by itself
    $output = & "$PSHOME\powershell.exe" @installArgs 2>&1 | Out-String
    $code = $LASTEXITCODE
    $ErrorActionPreference = 'Stop'
    if ($code -ne 0) {
        $last = @($output -split "`r?`n" | Where-Object { $_.Trim() }) | Select-Object -Last 1
        throw "the installer stopped: $last"
    }
    if (-not (Test-Plugin $dest)) { throw 'the new version was not copied completely' }
    $ok = $true
}
catch { $message = $_.Exception.Message }

$ErrorActionPreference = 'Continue'
$restored = $true
if (-not $ok -and $backedUp) {
    # Put the old version back over whatever is there.
    try { Copy-Tree $backup $dest }
    catch { $restored = $false; $message += " The old version could not be put back completely; it is saved in $backup" }
}
if (Test-Path -LiteralPath (Split-Path -Parent $resultFile)) {
    $result = @{ ok = $ok; version = $job.version; message = $message } | ConvertTo-Json -Compress
    try { [System.IO.File]::WriteAllText($resultFile, $result) } catch { }
}
if (-not $job.noRestart -and $appExe -and -not (Get-Process -ErrorAction SilentlyContinue | Where-Object $appFilter)) {
    Start-Process -FilePath $appExe -WorkingDirectory (Split-Path -Parent $appExe)
}
if ($restored) {
    Set-Location ([System.IO.Path]::GetTempPath())
    & "$env:SystemRoot\System32\cmd.exe" /d /c rd /s /q "\\?\$work" 2>$null
}
if ($ok) { exit 0 } else { exit 1 }
