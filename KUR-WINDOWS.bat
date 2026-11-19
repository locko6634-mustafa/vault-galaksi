@echo off
rem Ikinci Beyin - Windows tek tik kurulum. Cift tiklayin.
powershell -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0windows\kurulum.ps1"
if errorlevel 1 pause
