# Shared updater: edit it in shared/updater and run `node shared/updater/sync.js`.
#
# Installs, updates or removes the plugin described by plugin.json next to this file.
# Closes the Stream Dock software and starts it again. Key layouts and key settings are
# kept by the software itself; the plugin's own saved files ("keep" in plugin.json) are
# carried over. Uses only the PowerShell that comes with Windows.
param(
    [ValidateSet('install', 'uninstall')][string]$Mode = 'install',
    [string]$PluginsDir = '',   # use this plugins folder (the Update button and tests)
    [switch]$NoRestart          # leave the software alone (tests)
)
$ErrorActionPreference = 'Stop'
$plugin = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'plugin.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$src = Join-Path $PSScriptRoot $plugin.folder

function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Fail([string]$Text) { Say ''; Say $Text 'Red'; exit 1 }

# --- the software --------------------------------------------------------------
# The software itself, and everything running from its program or data folder (its other
# plugins). Nothing else on the PC is closed.
function Select-AppProcess($all, $dataDir) {
    $main = @($all | Where-Object { $_.Path -and $_.ProcessName -match '^Stream ?Dock( |$)' })
    $roots = @($main | ForEach-Object { Split-Path -Parent $_.Path }) + $dataDir | Select-Object -Unique
    $all | Where-Object { $p = $_.Path; $p -and @($roots | Where-Object { $p.StartsWith("$_\", 'OrdinalIgnoreCase') }).Count }
}
# Node and PowerShell running a file of this plugin.
function Select-PluginProcess($all, $dir) {
    foreach ($p in $all) {
        if ($p.ProcessId -eq $PID -or $p.Name -notmatch '^(node\w*|powershell|pwsh)\.exe$') { continue }
        if (([string]$p.CommandLine).Replace('/', '\').IndexOf("$dir\", [StringComparison]::OrdinalIgnoreCase) -ge 0) { $p }
    }
}
function Find-StreamDockExe($running) {
    $main = $running | Where-Object { $_.ProcessName -match '^Stream ?Dock( |$)' } | Select-Object -First 1
    if ($main) { return $main.Path }
    $isApp = { $_.Name -match '^Stream ?Dock.*\.exe$' -and $_.Name -notmatch 'unins' }
    foreach ($key in 'HKLM:\SOFTWARE\WOW6432Node', 'HKLM:\SOFTWARE', 'HKCU:\SOFTWARE') {
        $apps = Get-ItemProperty "$key\Microsoft\Windows\CurrentVersion\Uninstall\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Stream ?Dock' -and $_.InstallLocation }
        foreach ($a in $apps) {
            $exe = Get-ChildItem -LiteralPath $a.InstallLocation.Trim('"') -File -ErrorAction SilentlyContinue | Where-Object $isApp | Select-Object -First 1
            if ($exe) { return $exe.FullName }
        }
    }
    foreach ($root in ${env:ProgramFiles(x86)}, $env:ProgramFiles, "$env:LOCALAPPDATA\Programs") {
        if (-not $root) { continue }
        $exe = Get-ChildItem -LiteralPath $root -Directory -Filter 'Stream*Dock*' -ErrorAction SilentlyContinue |
            ForEach-Object { Get-ChildItem -LiteralPath $_.FullName -File -ErrorAction SilentlyContinue } | Where-Object $isApp | Select-Object -First 1
        if ($exe) { return $exe.FullName }
    }
}
function Stop-StreamDock {
    if ($NoRestart) { return $null }
    $dataDir = Split-Path -Parent $plugins
    if ((Split-Path -Leaf $dataDir) -notmatch 'Stream ?Dock') { $dataDir = $plugins }   # an unusual place: stay inside it
    $procs = @(Select-AppProcess @(Get-Process -ErrorAction SilentlyContinue) $dataDir)
    $exe = Find-StreamDockExe $procs
    $own = @(Select-PluginProcess @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue) $dest)
    if ($procs.Count) {
        Say 'Closing the Stream Dock software...'
        foreach ($p in $procs) { try { $null = $p.CloseMainWindow() } catch { } }
        Start-Sleep -Milliseconds 1500
        foreach ($p in $procs) { try { if (-not $p.HasExited) { $p.Kill() } } catch { } }
    }
    foreach ($p in $own) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue }
    foreach ($p in $procs) { try { $null = $p.WaitForExit(5000) } catch { } }
    Start-Sleep -Milliseconds 500
    return $exe
}
function Start-StreamDock($exe) {
    if ($NoRestart) { return }
    if ($exe -and (Test-Path -LiteralPath $exe)) {
        Say 'Starting the Stream Dock software...'
        Start-Process -FilePath $exe -WorkingDirectory (Split-Path -Parent $exe)
    }
    else { Say 'Please start the Stream Dock software yourself (it could not be found).' 'Yellow' }
}

# --- files ---------------------------------------------------------------------
function Remove-Folder($path) {
    for ($i = 0; $i -lt 6 -and (Test-Path -LiteralPath $path); $i++) {
        if ($i) { Start-Sleep -Seconds 1 }
        # \\?\ because saved files can have paths over 260 characters.
        $null = & "$env:SystemRoot\System32\cmd.exe" /d /c "rd /s /q `"\\?\$path`" 2>nul"
    }
    return -not (Test-Path -LiteralPath $path)
}
# Renames a folder: all of it moves or, if a file is in use, none of it.
function Move-Folder($from, $to) {
    for ($i = 0; $i -lt 6; $i++) {
        try { [System.IO.Directory]::Move($from, $to); return $true } catch { Start-Sleep -Seconds 1 }
    }
    return $false
}
function Copy-Folder($from, $to) {
    $null = & "$env:SystemRoot\System32\robocopy.exe" $from $to /E /R:3 /W:1 /NFL /NDL /NJH /NJS /NP
    if ($LASTEXITCODE -ge 8) { throw "could not copy $from (robocopy code $LASTEXITCODE)" }
}
# Copies the new version next to the old one and then swaps it in whole, so a failure at
# any point leaves the old version working.
function Install-Plugin {
    $new = "$dest.new"; $previous = "$dest.old"
    # An earlier install was cut off between the two renames: put the old version back first.
    if ((Test-Path -LiteralPath $previous) -and -not (Test-Path -LiteralPath $dest)) { $null = Move-Folder $previous $dest }
    foreach ($d in $new, $previous) {
        if (-not (Remove-Folder $d)) { throw "Could not remove $d - a file is still in use. Restart your PC and try again." }
    }
    try {
        Copy-Folder $src $new
        foreach ($item in $plugin.keep) {
            $from = Join-Path $dest $item
            if (Test-Path -LiteralPath $from -PathType Container) { Copy-Folder $from (Join-Path $new $item) }
            elseif (Test-Path -LiteralPath $from) { Copy-Item -LiteralPath $from -Destination (Join-Path $new $item) -Force }
        }
        Get-ChildItem -LiteralPath $src -Recurse -File | ForEach-Object { Unblock-File -LiteralPath ($new + $_.FullName.Substring($src.Length)) -ErrorAction SilentlyContinue }
    }
    catch { $why = $_.Exception.Message; $null = Remove-Folder $new; throw "Could not copy the plugin: $why" }
    $isUpdate = Test-Path -LiteralPath $dest
    if ($isUpdate -and -not (Move-Folder $dest $previous)) {
        $null = Remove-Folder $new
        throw "A file in $dest is still in use. Restart your PC and try again."
    }
    if (-not (Move-Folder $new $dest)) {
        if ($isUpdate) { $null = Move-Folder $previous $dest }
        $null = Remove-Folder $new
        throw 'Could not put the new version in place.'
    }
    if ($isUpdate -and -not (Remove-Folder $previous)) { Say "Could not delete $previous yet; the next install does." 'Yellow' }
}

# --- main ----------------------------------------------------------------------
$plugins = if ($PluginsDir) { $PluginsDir } else { Join-Path $env:APPDATA 'HotSpot\StreamDock\plugins' }
$dest = Join-Path $plugins $plugin.folder
if (-not (Test-Path -LiteralPath $plugins)) {
    Fail "Could not find the Stream Dock plugins folder ($plugins).`nInstall the Stream Dock AJAZZ software and open it once, then run this again."
}

if ($Mode -eq 'uninstall') {
    if (-not (Test-Path -LiteralPath $dest)) { Say "$($plugin.name) is not installed. Nothing to remove." 'Yellow'; exit 0 }
    $exe = Stop-StreamDock
    $removed = Remove-Folder $dest
    Start-StreamDock $exe
    if (-not $removed) { Fail "Could not remove every file in $dest. Quit the Stream Dock software from the tray and try again." }
    Say "$($plugin.name) has been removed." 'Green'
    exit 0
}

if (-not (Test-Path -LiteralPath (Join-Path $src 'manifest.json'))) {
    Fail "The plugin files are missing next to this installer.`nExtract (unzip) the whole download first, then run install.bat from the extracted folder."
}
$exe = Stop-StreamDock
try { Install-Plugin }
catch {
    $why = $_.Exception.Message
    Start-StreamDock $exe
    Fail "Nothing was changed. $why"
}
Say "$($plugin.name) is installed in $dest" 'Green'
Start-StreamDock $exe
if ($plugin.next) { Say ''; Say $plugin.next }
exit 0
