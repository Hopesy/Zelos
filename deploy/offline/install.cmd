@echo off
setlocal DisableDelayedExpansion
if not "%~1"=="" goto command
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0runtime\deploy.ps1" up
set "ZELOS_INSTALL_EXIT=%errorlevel%"
echo.
if not "%ZELOS_INSTALL_EXIT%"=="0" echo Zelos installation failed. Review the error above and README.md.
pause
exit /b %ZELOS_INSTALL_EXIT%

:command
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0runtime\deploy.ps1" %*
exit /b %errorlevel%
