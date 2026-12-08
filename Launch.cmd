@echo off
rem Lance le manager Claude Profiles directement depuis src\ (sans install.ps1).
start "" powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "%~dp0src\ClaudeProfilesManager.ps1"
