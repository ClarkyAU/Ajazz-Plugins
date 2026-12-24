@echo off
rem Closes the Ajazz software, removes the plugin and starts the software again.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Mode uninstall
echo.
pause
