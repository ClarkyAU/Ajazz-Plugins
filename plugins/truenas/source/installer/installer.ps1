param(
  [ValidateSet('install', 'uninstall')][string]$Mode = 'install',
  [string]$PluginsDir = '',   # use this plugins folder (the Update button and tests)
  [switch]$NoRestart          # for testing: don't stop/start the software
)
# Installs or removes the TrueNAS plugin for the Ajazz Stream Dock software.
# Uses only built-in Windows PowerShell. Your key layouts and plugin settings are
# kept by the Stream Dock software itself, so they survive a reinstall.

$ErrorActionPreference = 'Stop'
$PluginId = 'com.clarkyau.truenas.sdPlugin'
# Earlier versions used this folder name; it is removed on install/uninstall.
$OldPluginIds = @('com.homelab.truenas.sdPlugin')
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$MemoryFile = Join-Path $env:LOCALAPPDATA 'TrueNAS-StreamDock\streamdock-path.txt'

function Say([string]$Text, [string]$Color = 'Gray') { Write-Host $Text -ForegroundColor $Color }
function Fail([string]$Text) { Say ''; Say $Text 'Red'; exit 1 }

Say ''
if ($Mode -eq 'install') { Say 'Installing the TrueNAS plugin for Stream Dock' 'Cyan' }
else { Say 'Removing the TrueNAS plugin from Stream Dock' 'Cyan' }
Say ''

# ---------------------------------------------------------------- plugins folder
function Find-PluginsFolder {
  if ($PluginsDir) { if (Test-Path -LiteralPath $PluginsDir) { return $PluginsDir } else { return $null } }
  $default = Join-Path $env:APPDATA 'HotSpot\StreamDock\plugins'
  if (Test-Path $default) { return $default }
  $found = Get-ChildItem -Path $env:APPDATA -Directory -Recurse -Depth 3 -Filter 'plugins' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match 'StreamDock' } | Select-Object -First 1
  if ($found) { return $found.FullName }
  $base = Join-Path $env:APPDATA 'HotSpot\StreamDock'
  if (Test-Path $base) {
    New-Item -ItemType Directory -Force -Path $default | Out-Null
    return $default
  }
  return $null
}

# ---------------------------------------------------------------- the software
# The software itself, and everything running from its program or data folder
# (its other plugins). Nothing else on the PC is closed.
function Select-AppProcess($all, $dataDir) {
  $main = @($all | Where-Object { $_.Path -and $_.ProcessName -match '^Stream ?Dock( |$)' })
  $roots = @($main | ForEach-Object { Split-Path -Parent $_.Path }) + $dataDir | Select-Object -Unique
  $all | Where-Object { $p = $_.Path; $p -and @($roots | Where-Object { $p.StartsWith("$_\", 'OrdinalIgnoreCase') }).Count }
}
# Node and PowerShell running a file of this plugin (either name).
function Select-PluginProcess($all, $dirs) {
  foreach ($p in $all) {
    if ($p.ProcessId -eq $PID -or $p.Name -notmatch '^(node\w*|powershell|pwsh)\.exe$') { continue }
    $line = ([string]$p.CommandLine).Replace('/', '\')
    if (@($dirs | Where-Object { $line.IndexOf("$_\", [StringComparison]::OrdinalIgnoreCase) -ge 0 }).Count) { $p }
  }
}

function Find-StreamDockExe($procs) {
  # 1. the running app
  $main = $procs | Where-Object { $_.ProcessName -match '^Stream ?Dock( |$)' } | Select-Object -First 1
  if ($main) { try { if ($main.Path) { return $main.Path } } catch { } }
  # 2. remembered from an earlier install
  if (Test-Path $MemoryFile) {
    $p = (Get-Content $MemoryFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($p -and (Test-Path $p)) { return $p }
  }
  # 3. installed programs list
  $keys = @(
    'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
    'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')
  foreach ($k in $keys) {
    $apps = Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match 'Stream ?Dock' }
    foreach ($a in $apps) {
      if ($a.DisplayIcon) {
        $icon = ($a.DisplayIcon -replace ',\s*-?\d+$', '').Trim('"')
        if ($icon -match '\.exe$' -and (Test-Path $icon) -and ($icon -notmatch 'unins')) { return $icon }
      }
      if ($a.InstallLocation -and (Test-Path $a.InstallLocation)) {
        $exe = Get-ChildItem -Path $a.InstallLocation -Filter '*.exe' -ErrorAction SilentlyContinue |
          Where-Object { $_.Name -match 'Stream ?Dock' -and $_.Name -notmatch 'unins' } | Select-Object -First 1
        if ($exe) { return $exe.FullName }
      }
    }
  }
  # 4. usual install folders
  foreach ($root in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs'))) {
    if (-not $root) { continue }
    $exe = Get-ChildItem -Path $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'Stream ?Dock|AJAZZ|HotSpot' } |
      ForEach-Object { Get-ChildItem -Path $_.FullName -Filter '*.exe' -Recurse -Depth 1 -ErrorAction SilentlyContinue } |
      Where-Object { $_.Name -match 'Stream ?Dock' -and $_.Name -notmatch 'unins' } | Select-Object -First 1
    if ($exe) { return $exe.FullName }
  }
  return $null
}

function Stop-StreamDock {
  if ($NoRestart) { return @{ Exe = $null; WasRunning = $false } }
  $dataDir = Split-Path -Parent $plugins
  if ((Split-Path -Leaf $dataDir) -notmatch 'Stream ?Dock') { $dataDir = $plugins }   # an unusual place: stay inside it
  $procs = @(Select-AppProcess @(Get-Process -ErrorAction SilentlyContinue) $dataDir)
  $exe = Find-StreamDockExe $procs
  # also stop any copy of this plugin that is still running
  $dirs = @(@($PluginId) + $OldPluginIds | ForEach-Object { Join-Path $plugins $_ })
  $plugin = @(Select-PluginProcess @(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue) $dirs)
  if ($procs.Count -gt 0) {
    Say 'Closing the Stream Dock software...'
    foreach ($p in $procs) { try { $p.CloseMainWindow() | Out-Null } catch { } }
    Start-Sleep -Milliseconds 1500
    foreach ($p in $procs) { try { if (-not $p.HasExited) { $p.Kill() } } catch { } }
  }
  foreach ($p in $plugin) { try { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } catch { } }
  for ($i = 0; $i -lt 20; $i++) {
    if (@($procs | Where-Object { try { -not $_.HasExited } catch { $false } }).Count -eq 0) { break }
    Start-Sleep -Milliseconds 500
  }
  Start-Sleep -Milliseconds 500
  if ($exe) {
    try {
      New-Item -ItemType Directory -Force -Path (Split-Path $MemoryFile) | Out-Null
      Set-Content -Path $MemoryFile -Value $exe -Encoding UTF8
    } catch { }
  }
  return @{ Exe = $exe; WasRunning = ($procs.Count -gt 0) }
}

function Start-StreamDock($info) {
  if ($NoRestart) { return }
  if ($info.Exe -and (Test-Path $info.Exe)) {
    Say 'Starting the Stream Dock software...'
    Start-Process -FilePath $info.Exe -WorkingDirectory (Split-Path $info.Exe) | Out-Null
  } else {
    Say 'Please start the Stream Dock software yourself (I could not find it).' 'Yellow'
  }
}

# ---------------------------------------------------------------- main
$plugins = Find-PluginsFolder
if (-not $plugins) {
  Fail "I couldn't find the Stream Dock software's plugins folder.`nIs the AJAZZ Stream Dock software installed and has it been opened at least once?"
}
$dest = Join-Path $plugins $PluginId
function Remove-OldVersions {
  foreach ($old in $OldPluginIds) {
    $p = Join-Path $plugins $old
    if (Test-Path $p) {
      try { Remove-Item -Path $p -Recurse -Force; Say "Removed the old copy ($old)." }
      catch { Say "Could not remove the old copy in $p - please delete that folder yourself." 'Yellow' }
    }
  }
}

function Remove-Folder($path) {
  for ($i = 0; $i -lt 6; $i++) {
    try { Remove-Item -LiteralPath $path -Recurse -Force -ErrorAction Stop; return $true } catch { Start-Sleep -Seconds 1 }
  }
  return $false
}
# Renames a folder: all of it moves or, if a file is in use, none of it.
function Move-Folder($from, $to) {
  for ($i = 0; $i -lt 6; $i++) {
    try { [System.IO.Directory]::Move($from, $to); return $true } catch { Start-Sleep -Seconds 1 }
  }
  return $false
}
# Copies the new version next to the old one and then swaps it in whole, so a
# failure at any point leaves the old version working.
function Install-Plugin($src) {
  $new = "$dest.new"; $previous = "$dest.old"
  # An earlier install was cut off between the two renames: put the old version back first.
  if ((Test-Path -LiteralPath $previous) -and -not (Test-Path -LiteralPath $dest)) { $null = Move-Folder $previous $dest }
  foreach ($d in $new, $previous) {
    if ((Test-Path -LiteralPath $d) -and -not (Remove-Folder $d)) { throw "Could not remove $d - a file is still in use. Restart your PC and try again." }
  }
  try {
    Copy-Item -LiteralPath $src -Destination $new -Recurse -Force
    foreach ($item in 'cache', 'plugin.log', 'plugin.log.1') {   # keep the icon cache and the log
      $p = Join-Path $dest $item
      if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p -Destination $new -Recurse -Force }
    }
    Get-ChildItem -LiteralPath $new -Recurse -File | Unblock-File -ErrorAction SilentlyContinue
  } catch { $why = $_.Exception.Message; $null = Remove-Folder $new; throw "Could not copy the plugin: $why" }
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

if ($Mode -eq 'install') {
  $src = Join-Path $Here $PluginId
  if (-not (Test-Path (Join-Path $src 'manifest.json'))) {
    Fail "The plugin files are missing next to install.bat.`nPlease extract (unzip) the whole download first, then run install.bat from the extracted folder."
  }
  $info = Stop-StreamDock
  try {
    Install-Plugin $src
  } catch {
    $why = $_.Exception.Message
    Start-StreamDock $info
    Fail "Nothing was changed. $why"
  }
  Remove-OldVersions
  Say "Installed to $dest" 'Green'
  Start-StreamDock $info
  Say ''
  Say 'Done! In the Stream Dock software, find the "TrueNAS" group, drag a key' 'Green'
  Say 'onto your deck, then enter your TrueNAS address and API key in its settings.' 'Green'
} else {
  $anyOld = @($OldPluginIds | Where-Object { Test-Path (Join-Path $plugins $_) }).Count -gt 0
  if (-not (Test-Path $dest) -and -not $anyOld) {
    Say 'The TrueNAS plugin is not installed. Nothing to remove.' 'Yellow'
    exit 0
  }
  $info = Stop-StreamDock
  try {
    Remove-OldVersions
    if (Test-Path $dest) { Remove-Item -Path $dest -Recurse -Force }
  } catch {
    Say $_.Exception.Message 'Red'
    Start-StreamDock $info
    Fail 'Could not remove every file. Close the Stream Dock software from the tray and try again.'
  }
  Say 'The TrueNAS plugin has been removed.' 'Green'
  Start-StreamDock $info
}
exit 0
