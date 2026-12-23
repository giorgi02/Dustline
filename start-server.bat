@echo off
setlocal
cd /d "%~dp0"
if exist "%~dp0dustline.exe" (
  "%~dp0dustline.exe"
) else (
  if not exist "release\dustline.exe" call build.bat
  if not exist "release\dustline.exe" (
    pause
    exit /b 1
  )
  "release\dustline.exe"
)
if errorlevel 1 pause
