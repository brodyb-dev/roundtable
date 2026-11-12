<#
.SYNOPSIS
  Measures how much memory Roundtable uses: roundtable.exe plus every process
  it started (the msedgewebview2.exe processes that draw the window).

.DESCRIPTION
  Walks the process tree down from roundtable.exe and adds up:
    - Private bytes: memory only this app uses (best single number to compare)
    - Working set:   memory currently in RAM, including shared parts
  Ollama is NOT included: it's a separate program, not started by Roundtable.

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\measure-ram.ps1
  powershell -ExecutionPolicy Bypass -File scripts\measure-ram.ps1 -ProcessId 1234
#>
param(
    # Measure this process id. If left out, the first roundtable.exe found is used.
    [int]$ProcessId = 0
)

# One snapshot of all processes, so parent/child links are consistent.
$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, PrivatePageCount, WorkingSetSize

if ($ProcessId -eq 0) {
    $root = $all | Where-Object { $_.Name -eq 'roundtable.exe' } | Select-Object -First 1
    if (-not $root) {
        Write-Output "Roundtable isn't running. Start it, then run this script again."
        exit 1
    }
    $ProcessId = [int]$root.ProcessId
}

# Collect the root and all of its descendants (children, grandchildren, ...).
$tree = New-Object System.Collections.Generic.List[object]
$queue = New-Object System.Collections.Generic.Queue[int]
$queue.Enqueue($ProcessId)
while ($queue.Count -gt 0) {
    $id = $queue.Dequeue()
    $proc = $all | Where-Object { $_.ProcessId -eq $id }
    if ($proc) { $tree.Add($proc) }
    foreach ($child in ($all | Where-Object { $_.ParentProcessId -eq $id })) {
        $queue.Enqueue([int]$child.ProcessId)
    }
}

$mb = 1MB
$rows = $tree | ForEach-Object {
    [pscustomobject]@{
        Pid          = $_.ProcessId
        Name         = $_.Name
        'Private MB' = [math]::Round($_.PrivatePageCount / $mb, 1)
        'Working MB' = [math]::Round($_.WorkingSetSize / $mb, 1)
    }
}
$rows | Sort-Object 'Private MB' -Descending | Format-Table -AutoSize | Out-String | Write-Output

$private = ($tree | Measure-Object -Property PrivatePageCount -Sum).Sum / $mb
$working = ($tree | Measure-Object -Property WorkingSetSize -Sum).Sum / $mb
Write-Output ("Processes: {0}" -f $tree.Count)
Write-Output ("TOTAL private bytes: {0:N1} MB" -f $private)
Write-Output ("TOTAL working set:   {0:N1} MB" -f $working)
