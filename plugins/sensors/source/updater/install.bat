@echo off
rem Closes the Ajazz software, installs the plugin and starts the software again.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1"
echo.
pause
