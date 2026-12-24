@echo off
rem Undo the Soundpad patch: puts the store plugin back exactly as it was.
rem All on one line, because this file is deleted along with the patch.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0patch\uninstall.ps1" -PluginsDir "%~dp0.." & pause & exit /b
