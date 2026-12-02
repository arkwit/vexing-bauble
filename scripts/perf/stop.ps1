# Stops the measuring setup of scripts/perf/serve.mjs (ports 8001 and 3001),
# for when it runs without a console to press Ctrl+C in.
#
# Ends serve.mjs and the servers on those ports, each with its child
# processes, but only processes of this folder: another program listening on
# 8001 or 3001 is left alone.
$root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$ports = 8001, 3001

function Test-OfThisFolder($process) {
    $null -ne $process.CommandLine -and
        $process.CommandLine.IndexOf($root, [StringComparison]::OrdinalIgnoreCase) -ge 0
}

$processes = Get-CimInstance Win32_Process
$owners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -in $ports } |
    Select-Object -ExpandProperty OwningProcess -Unique
$servers = $processes |
    Where-Object { $_.ProcessId -in @($owners) -and (Test-OfThisFolder $_) } |
    Select-Object -ExpandProperty ProcessId
# node scripts/perf/serve.mjs, started from this folder, names it relative to it.
$serve = $processes |
    Where-Object { $_.Name -eq "node.exe" -and $_.CommandLine -like "*scripts?perf?serve.mjs*" } |
    Select-Object -ExpandProperty ProcessId
$others = @($owners) | Where-Object { $_ -and $_ -notin @($servers) }
foreach ($id in $others) {
    $name = ($processes | Where-Object ProcessId -eq $id).Name
    Write-Host "Left alone: $name (PID $id) listens on port 8001 or 3001 but is not part of the measuring setup." -ForegroundColor Yellow
}
foreach ($id in @($serve) + @($servers) | Where-Object { $_ }) {
    $null = taskkill /PID $id /T /F 2>&1
}
# taskkill fails for processes that ended with their parent; that is fine.
exit 0
