# Run in the current PowerShell session before npm.cmd start.
# Each invocation creates a distinct location. No credentials are needed here.
$env:DISPATCH_DATA_DIR = Join-Path $env:LOCALAPPDATA ("Dispatch-Demo-" + [guid]::NewGuid().ToString("N"))
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
