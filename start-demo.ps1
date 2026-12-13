# Launch RevRecover AI prototype locally (zero-Docker, SQLite + Free Neural Voice)
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path

Write-Host "Starting RevRecover Backend on http://127.0.0.1:8000 ..."
$backend = Start-Process -FilePath "python" `
  -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", "8000" `
  -WorkingDirectory (Join-Path $Root "backend") `
  -PassThru

Write-Host "Starting RevRecover Frontend on http://127.0.0.1:5173 ..."
$frontend = Start-Process -FilePath "npm.cmd" `
  -ArgumentList "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173" `
  -WorkingDirectory (Join-Path $Root "frontend") `
  -PassThru

Write-Host ""
Write-Host "RevRecover Demo is running!"
Write-Host "  Dashboard : http://127.0.0.1:5173"
Write-Host "  API Docs  : http://127.0.0.1:8000/docs"
Write-Host "  Press Ctrl+C or stop PIDs $($backend.Id), $($frontend.Id) to exit."

try {
  Wait-Process -Id $backend.Id, $frontend.Id
} finally {
  if (!$backend.HasExited) { Stop-Process -Id $backend.Id -Force }
  if (!$frontend.HasExited) { Stop-Process -Id $frontend.Id -Force }
}
