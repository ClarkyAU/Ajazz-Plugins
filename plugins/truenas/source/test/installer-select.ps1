# Which programs would installer.ps1 close? Only its two Select- functions are loaded, with a made-up list.
$file = Join-Path (Split-Path -Parent $PSScriptRoot) 'installer\installer.ps1'
$ast = [Management.Automation.Language.Parser]::ParseFile($file, [ref]$null, [ref]$null)
$ast.FindAll({ param($n) $n -is [Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -like 'Select-*' }, $true) | ForEach-Object { Invoke-Expression $_.Extent.Text }
$data = 'C:\Users\x\AppData\Roaming\HotSpot\StreamDock'
function P($id, $name, $path) { [pscustomobject]@{ Id = $id; ProcessName = $name; Path = $path } }
$app = Select-AppProcess @(
  (P 1 'Stream Dock AJAZZ' 'C:\Program Files (x86)\Stream Dock AJAZZ Global\Stream Dock AJAZZ.exe'),
  (P 2 'node20' 'C:\Program Files (x86)\Stream Dock AJAZZ Global\node\node20.exe'),
  (P 3 'app' "$data\plugins\other.sdPlugin\app.exe"),
  (P 4 'editor' 'C:\Users\x\My Drive\Stream Dock\editor.exe'),
  (P 5 'StreamDockHelperByOthers' 'D:\Tools\StreamDockHelperByOthers.exe'),
  (P 6 'node' 'C:\Program Files\nodejs\node.exe'),
  (P 7 'secret' $null)) $data
function C($id, $name, $line) { [pscustomobject]@{ ProcessId = $id; Name = $name; CommandLine = $line } }
$dirs = "$data\plugins\com.clarkyau.truenas.sdPlugin", "$data\plugins\com.homelab.truenas.sdPlugin"
$plugin = Select-PluginProcess @(
  (C 11 'node20.exe' "node20.exe `"$data\plugins\com.clarkyau.truenas.sdPlugin\plugin\index.js`" -port 1"),
  (C 12 'node.exe' ("node.exe " + $dirs[1].Replace('\', '/') + '/plugin/index.js')),
  (C 13 'notepad.exe' "notepad.exe $data\plugins\com.clarkyau.truenas.sdPlugin\plugin.log"),
  (C 14 'node.exe' 'node.exe C:\work\com.clarkyau.truenas.sdPlugin\plugin\index.js'),
  (C 15 'powershell.exe' 'powershell.exe -File C:\Temp\TrueNASUpdate-1\update.ps1 -PluginsDir "C:\Users\x\AppData\Roaming\HotSpot\StreamDock\plugins"')) $dirs
"app: $(@($app | ForEach-Object Id) -join ',') | plugin: $(@($plugin | ForEach-Object ProcessId) -join ',')"
