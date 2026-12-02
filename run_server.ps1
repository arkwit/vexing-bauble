# Windows counterpart of run_server.sh: starts the FastAPI backend and the
# Next.js frontend in this console. Press Ctrl+C to stop both.
#
# Usage: .\run_server.ps1        (or right-click > "Run with PowerShell")
#        .\run_server.ps1 -Dev   for development
#
# Without -Dev, the frontend runs as a production build (next start): pages
# are not compiled on first visit and React runs several times faster than in
# development mode. The build is redone before the start whenever a source
# file was changed, added or deleted since the last build, so a change shows
# after a restart.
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

# What the build is made from: every file in these folders, and these files,
# each with its size and time of change (tests do not end up in the build).
# Kept next to the build after it succeeded; a file changed, added, deleted
# or renamed since then means the build is out of date.
$BuildInputs = @("app", "types", "public", "next.config.ts", "package.json", "package-lock.json",
    "tsconfig.json", "postcss.config.mjs", ".env", ".env.local", ".env.production", ".env.production.local")
$BuildFingerprint = Join-Path $PSScriptRoot ".next\build-inputs.txt"

function Get-BuildInputs {
    $files = $BuildInputs |
        ForEach-Object { Join-Path $PSScriptRoot $_ } |
        Where-Object { Test-Path $_ } |
        ForEach-Object { Get-ChildItem -LiteralPath $_ -Recurse -File -Force } |
        Where-Object { $_.Name -notlike "*.test.ts" } |
        Sort-Object FullName
    $lines = foreach ($file in $files) {
        "$($file.FullName.Substring($PSScriptRoot.Length + 1))|$($file.Length)|$($file.LastWriteTimeUtc.Ticks)"
    }
    return ($lines -join "`n")
}

function Test-BuildOutdated {
    if (-not (Test-Path (Join-Path $PSScriptRoot ".next\BUILD_ID")) -or -not (Test-Path $BuildFingerprint)) {
        return $true
    }
    return [System.IO.File]::ReadAllText($BuildFingerprint) -cne (Get-BuildInputs)
}

# next start and next build of this folder: a build replaces what a running
# production server (a second run_server.ps1, or scripts/perf/serve.mjs)
# serves its pages and scripts from, in .next, and it would answer with
# errors until restarted. next dev uses .next/dev and is not affected.
function Get-BuildersAndServers {
    $folder = [regex]::Escape($PSScriptRoot)
    Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
        Where-Object { $_.CommandLine -match "$folder.*[\\/]next[\\/]dist[\\/]bin[\\/]next`"?\s+(start|build)\b" }
}

if (-not $Dev -and (Test-BuildOutdated)) {
    $running = @(Get-BuildersAndServers)
    if ($running.Count -gt 0) {
        Write-Host "The frontend has changed, but a production server or build of this folder is running and a new build would break it:" -ForegroundColor Red
        $running | ForEach-Object { Write-Host "  $($_.CommandLine)" }
        Write-Host "Stop it first (Ctrl+C in its console, or scripts\perf\stop.ps1 for the measuring setup)." -ForegroundColor Red
        exit 1
    }
    Write-Host "Building the frontend (only after changes; takes a minute) ..." -ForegroundColor Green
    # Read before building: a file saved during the build must build again.
    $inputs = Get-BuildInputs
    Remove-Item -LiteralPath $BuildFingerprint -ErrorAction SilentlyContinue
    & node $NextBin build
    if ($LASTEXITCODE -ne 0) {
        Write-Host "The build failed; nothing was started. '.\run_server.ps1 -Dev' starts the development server." -ForegroundColor Red
        exit 1
    }
    # Without a BOM or a final line break, so that it reads back unchanged.
    [System.IO.File]::WriteAllText($BuildFingerprint, $inputs)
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
