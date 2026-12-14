@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "ELECTRON_RUN_AS_NODE="
if exist "release\Dispatch-win-x64\Dispatch.exe" (
  start "" "release\Dispatch-win-x64\Dispatch.exe"
  popd
  exit /b 0
)
where node.exe >nul 2>nul || goto failed
if not exist "node_modules\esbuild\package.json" call npm.cmd ci
if errorlevel 1 goto failed
if not exist "node_modules\electron\dist\electron.exe" node node_modules\electron\install.js
if errorlevel 1 goto failed
call npm.cmd start
if errorlevel 1 goto failed
popd
exit /b 0
:failed
echo Dispatch could not start. Check Node.js 24+ and the error above.
pause
popd
exit /b 1
