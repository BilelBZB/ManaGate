$ErrorActionPreference = 'Stop'
$encoding = New-Object System.Text.UTF8Encoding($false)
[Console]::InputEncoding = $encoding
[Console]::OutputEncoding = $encoding
Add-Type -Path (Join-Path $PSScriptRoot 'RoleJob.cs')
$ticket = [Console]::In.ReadLine()
if (-not $ticket) { throw 'Empty cell ticket' }
$worker = Join-Path (Split-Path $PSScriptRoot -Parent) 'owner-client.mjs'
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$start.Arguments = '"' + $worker + '"'
$start.UseShellExecute = $false
$start.CreateNoWindow = $true
$start.RedirectStandardInput = $true
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
try {
    $result = [Mana.P3.RoleJob]::Run($start, $ticket, 900)
    [Console]::WriteLine((@{exit=$result.Exit; processes=$result.Processes; drained=$true; timedOut=$false} | ConvertTo-Json -Compress))
} catch {
    if ($_.Exception.GetBaseException() -isnot [System.TimeoutException]) { throw }
    [Console]::WriteLine((@{exit=124; drained=$true; timedOut=$true} | ConvertTo-Json -Compress))
}
