@echo off
rem Bambu Monitor uninstaller: closes the Ajazz software, removes the plugin, starts the software again.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Action uninstall
pause
