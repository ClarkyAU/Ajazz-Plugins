# Builds ..\AjazzPluginStore.exe with the C# compiler that comes with Windows. -Test builds and runs the tests instead.
param([switch]$Test, [string]$Out = '')
$ErrorActionPreference = 'Stop'
$net = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
$here = $PSScriptRoot
if (-not $Out) { $Out = if ($Test) { Join-Path $env:TEMP 'AjazzPluginStoreTest.exe' } else { Join-Path (Split-Path -Parent $here) 'AjazzPluginStore.exe' } }
$refs = 'System.dll', 'System.Core.dll', 'System.Net.Http.dll', 'System.IO.Compression.dll', 'System.IO.Compression.FileSystem.dll', 'System.Management.dll',
    'System.Web.Extensions.dll', 'System.Windows.Forms.dll', 'System.Xaml.dll', 'WPF\WindowsBase.dll', 'WPF\PresentationCore.dll', 'WPF\PresentationFramework.dll'
$options = @('/nologo', '/optimize+', '/codepage:65001', '/warnaserror+', '/platform:anycpu', "/out:$Out", "/win32icon:$here\app.ico", "/win32manifest:$here\app.manifest",
    "/resource:$here\Window.xaml,Window.xaml", "/resource:$here\app.ico,app.ico") + ($refs | ForEach-Object { "/r:$net\$_" })
$options += if ($Test) { '/target:exe', '/main:StoreTest', "$here\test\StoreTest.cs" } else { '/target:winexe', '/main:AjazzPluginStore.Program' }
& "$net\csc.exe" $options "$here\Store.cs" "$here\Settings.cs" "$here\Window.cs" "$here\..\..\shared\updater\PluginFolder.cs"
if ($LASTEXITCODE) { exit $LASTEXITCODE }
if ($Test) { & $Out (Resolve-Path "$here\..\.."); exit $LASTEXITCODE }
Write-Host "Built $Out ($([math]::Round((Get-Item $Out).Length / 1KB)) KB)"
