# Windows counterpart of run_server.sh: starts the FastAPI backend and the
# Next.js frontend in this console. Press Ctrl+C to stop both.
#
# Usage: .\run_server.ps1        (or right-click > "Run with PowerShell")
#        .\run_server.ps1 -Dev   for development
#
# Without -Dev, the frontend runs as a production build (next start): pages
# are not compiled on first visit and React runs several times faster than in
# development mode. The build is redone before the start whenever a source
# file is newer than the last build, so a change shows after a restart.
# -Dev starts the development server (next dev), which shows changes at once.

param(
    [switch]$Dev
)

$BackendPort = 8000
$BackendDir = Join-Path $PSScriptRoot "backend"
$Fastapi = Join-Path $BackendDir ".venv\Scripts\fastapi.exe"
$NextBin = Join-Path $PSScriptRoot "node_modules\next\dist\bin\next"

if (-not (Test-Path $Fastapi)) {
    Write-Host "Backend is not set up yet. In the backend folder, run:" -ForegroundColor Red
    Write-Host "  python -m venv .venv"
    Write-Host "  .venv\Scripts\python -m pip install ((Get-Content requirements.txt) -notmatch '^uvloop')"
    exit 1
}
if (-not (Test-Path $NextBin)) {
    Write-Host "Frontend is not set up yet. Run 'npm install' in $PSScriptRoot" -ForegroundColor Red
    exit 1
}

# Point the frontend at the backend started below. A variable already in the
# environment takes precedence over .env.local, so no .env.local is needed.
# The build needs it as well: prerendering stops at the first backend fetch,
# but only once it has the URL.
$env:BACKEND_URL = "http://127.0.0.1:$BackendPort"

# The file next build writes last; a source file newer than it means the
# build is out of date. Tests do not end up in the build.
function Test-BuildOutdated {
    $buildId = Join-Path $PSScriptRoot ".next\BUILD_ID"
    if (-not (Test-Path $buildId)) {
        return $true
    }
    $builtAt = (Get-Item $buildId).LastWriteTimeUtc
    $sources = @("app", "types", "public", "next.config.ts", "package-lock.json", "tsconfig.json") |
        ForEach-Object { Join-Path $PSScriptRoot $_ } |
        Where-Object { Test-Path $_ }
    $newer = Get-ChildItem -Path $sources -Recurse -File |
        Where-Object { $_.Name -notlike "*.test.ts" -and $_.LastWriteTimeUtc -gt $builtAt } |
        Select-Object -First 1
    return $null -ne $newer
}

if (-not $Dev -and (Test-BuildOutdated)) {
    Write-Host "Building the frontend (only after changes; takes a minute) ..." -ForegroundColor Green
    & node $NextBin build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "The build failed; nothing was started. '.\run_server.ps1 -Dev' starts the development server." -ForegroundColor Red
        exit 1
    }
}

$servers = @()
try {
    # Run from backend/ so the SQLite file lands in backend/collection.db.
    # Bound to 127.0.0.1 only: no firewall prompt, not reachable from the network.
    $servers += Start-Process -FilePath $Fastapi `
        -ArgumentList "run", "--host", "127.0.0.1", "--port", $BackendPort `
        -WorkingDirectory $BackendDir -NoNewWindow -PassThru -ErrorAction Stop

    # Equivalent to 'npm run start' or 'npm run dev', but calls Next directly
    # so Ctrl+C does not end in cmd's "Terminate batch job (Y/N)?" prompt.
    $mode = if ($Dev) { "dev" } else { "start" }
    $servers += Start-Process -FilePath "node" -ArgumentList "`"$NextBin`"", $mode `
        -WorkingDirectory $PSScriptRoot -NoNewWindow -PassThru -ErrorAction Stop

    Write-Host "Frontend: http://localhost:3000   Backend: $env:BACKEND_URL/docs" -ForegroundColor Green
    if (-not $Dev) {
        Write-Host "Production mode: restart to see code changes, or use -Dev while developing." -ForegroundColor Green
    }
    Write-Host "Press Ctrl+C to stop both servers." -ForegroundColor Green

    while (-not ($servers | Where-Object HasExited)) {
        Start-Sleep -Milliseconds 500
    }
    Write-Host "A server stopped on its own; stopping the other one." -ForegroundColor Yellow
}
finally {
    # Ctrl+C also reaches both servers directly, so give them a moment to shut
    # down cleanly before force-stopping whatever is left, child processes included.
    $deadline = (Get-Date).AddSeconds(5)
    while (($servers | Where-Object { -not $_.HasExited }) -and (Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 200
    }
    foreach ($server in $servers | Where-Object { -not $_.HasExited }) {
        $null = taskkill /PID $server.Id /T /F 2>&1
    }
}
