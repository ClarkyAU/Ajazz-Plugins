# Updates the Now Playing plugin. Started by plugin/index.js (src/update.js) from
# a copy in a temporary folder that also holds the downloaded update.zip.
#   -Step Unpack    unpacks update.zip and checks it is this plugin and version
#   -Step Start     starts the next step in its own hidden window and returns
#   -Step Install   runs the new version's install.ps1; restores the old version
#                   and restarts the Stream Dock software if that fails
param(
    [Parameter(Mandatory = $true)][ValidateSet('Unpack', 'Start', 'Install')][string]$Step,
    [Parameter(Mandatory = $true)][string]$Version,
    [string]$PluginsDir = '',
    [switch]$NoRestart          # for testing: don't stop/start the software
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$folder = 'com.clarkyau.nowplaying' + '.sdPlugin'
$work = $PSScriptRoot
$package = Join-Path $work 'new\NowPlaying'

function Get-InstalledVersion($dir) {
    try { return [string](Get-Content -LiteralPath (Join-Path $dir 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json).Version } catch { return '' }
}
function Test-Plugin($dir) {
    foreach ($f in 'plugin\index.js', 'plugin\media.ps1', 'plugin\update.ps1', 'plugin\assets\resvg.wasm', 'propertyInspector\index.html') {
        if (-not (Test-Path -LiteralPath (Join-Path $dir $f))) { return $false }
    }
    return (Get-InstalledVersion $dir) -eq $Version
}

if ($Step -eq 'Unpack') {
    try {
        Expand-Archive -LiteralPath (Join-Path $work 'update.zip') -DestinationPath (Join-Path $work 'new') -Force
        if (-not (Test-Path -LiteralPath (Join-Path $package 'install.ps1')) -or -not (Test-Plugin (Join-Path $package $folder))) {
            throw "the download is not a complete version $Version"
        }
        exit 0
    }
    catch { Write-Output $_.Exception.Message; exit 1 }
}

if ($Step -eq 'Start') {
    try {
        $line = '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{0}" -Step Install -Version {1} -PluginsDir "{2}"' -f $PSCommandPath, $Version, $PluginsDir
        if ($NoRestart) { $line += ' -NoRestart' }
        Start-Process -FilePath "$PSHOME\powershell.exe" -ArgumentList $line -WorkingDirectory ([System.IO.Path]::GetTempPath()) -WindowStyle Hidden
        exit 0
    }
    catch { Write-Output $_.Exception.Message; exit 1 }
}

# --- Install -----------------------------------------------------------------
$dest = Join-Path $PluginsDir $folder
$backup = Join-Path $work 'backup'
$appFilter = {
    $_.Path -and $_.Path -match 'StreamDock|Stream Dock|HotSpot' -and $_.ProcessName -match 'Stream ?Dock'
}
$app = Get-Process -ErrorAction SilentlyContinue | Where-Object $appFilter | Select-Object -First 1
$appExe = if ($app) { $app.Path } else { $null }

$ok = $false
$message = ''
try {
    Copy-Item -LiteralPath $dest -Destination $backup -Recurse -Force
    $installArgs = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', (Join-Path $package 'install.ps1'), '-PluginsDir', $PluginsDir, '-Yes')
    if ($NoRestart) { $installArgs += '-NoRestart' }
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
if (-not $ok -and (Test-Path -LiteralPath (Join-Path $backup 'manifest.json'))) {
    # Put the old version back over whatever is there.
    if (-not (Test-Path -LiteralPath $dest)) { $null = New-Item -ItemType Directory -Force -Path $dest }
    try { Copy-Item -Path (Join-Path $backup '*') -Destination $dest -Recurse -Force -ErrorAction Stop }
    catch { $restored = $false; $message += " The old version could not be put back completely; it is saved in $backup" }
}
if (Test-Path -LiteralPath $dest) {
    $result = @{ ok = $ok; version = $Version; message = $message } | ConvertTo-Json -Compress
    try { [System.IO.File]::WriteAllText((Join-Path $dest 'update-result.json'), $result) } catch { }
}
if (-not $NoRestart -and $appExe -and -not (Get-Process -ErrorAction SilentlyContinue | Where-Object $appFilter)) {
    Start-Process -FilePath $appExe -WorkingDirectory (Split-Path -Parent $appExe)
}
if ($restored) {
    Set-Location ([System.IO.Path]::GetTempPath())
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
if ($ok) { exit 0 } else { exit 1 }
