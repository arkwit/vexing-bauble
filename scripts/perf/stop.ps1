# Stops the measuring setup of scripts/perf/serve.mjs (ports 8001 and 3001),
# for when it runs without a console to press Ctrl+C in.
$ports = 8001, 3001
$owners = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalPort -in $ports } |
    Select-Object -ExpandProperty OwningProcess -Unique
$serve = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" |
    Where-Object { $_.CommandLine -like "*scripts*perf*serve.mjs*" } |
    Select-Object -ExpandProperty ProcessId
foreach ($id in @($serve) + @($owners) | Where-Object { $_ }) {
    $null = taskkill /PID $id /T /F 2>&1
}
# taskkill fails for processes that ended with their parent; that is fine.
exit 0
