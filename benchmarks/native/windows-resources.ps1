$ErrorActionPreference = 'Stop'
$root = (Get-Item (Join-Path $PSScriptRoot '..\..')).FullName
$repo = [IO.File]::ReadAllText("$env:RUNNER_TEMP\corpus-path.txt")
$store = Join-Path $env:RUNNER_TEMP ('resources-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($store)
$arms = @('git','rtk','typescript','rust')
$rows = foreach ($iteration in 0..11) {
  foreach ($task in @('status','diff')) {
    foreach ($j in 0..3) {
      $arm = $arms[($j+$iteration)%4]
      $info = [Diagnostics.ProcessStartInfo]::new()
      $info.UseShellExecute = $false
      $info.CreateNoWindow = $true
      $info.WorkingDirectory = $repo
      $info.RedirectStandardOutput = $true
      $info.RedirectStandardError = $true
      $info.Environment['MANA_HOME'] = $store
      $info.Environment['MANA_SESSION_ID'] = 'SAMPLE'
      $info.Environment['MANA_CONTEXT_MODE'] = 'minimal'
      $info.Environment['GIT_CONFIG_NOSYSTEM'] = '1'
      $info.Environment['GIT_CONFIG_GLOBAL'] = Join-Path $store 'empty'
      $info.Environment['RTK_DB_PATH'] = Join-Path $store 'history.db'
      $info.Environment['RTK_RECALL_DB'] = Join-Path $store 'recall.db'
      $info.Environment['LC_ALL'] = 'C'
      $info.Environment['TERM'] = 'dumb'
      $info.Environment['NO_COLOR'] = '1'
      switch ($arm) {
        git { $info.FileName = (Get-Command git.exe).Source; $argv = @($task) }
        rtk { $info.FileName = $env:MANA_COMPARE_RTK; $argv = @('git',$task) }
        typescript { $info.FileName=(Get-Command node.exe).Source; $argv=@((Join-Path $root 'dist\cli\index.js'),'reduce','--','git',$task) }
        rust { $info.FileName=Join-Path $env:CARGO_TARGET_DIR 'release\mana-representation-lab.exe'; $argv=@('capture','store','git',$task) }
      }
      foreach ($argument in $argv) { $info.ArgumentList.Add($argument) }
      $p = [Diagnostics.Process]::Start($info)
      try {
        $stdout=$p.StandardOutput.ReadToEndAsync()
        $stderr=$p.StandardError.ReadToEndAsync()
        $peak=0L
        $totalCpu=0.0
        while (!$p.HasExited) {
          try {
            $p.Refresh()
            $peak=[Math]::Max($peak,$p.PeakWorkingSet64)
            $totalCpu=[Math]::Max($totalCpu,$p.TotalProcessorTime.TotalMilliseconds)
          } catch [InvalidOperationException] {}
          [Threading.Thread]::Sleep(2)
        }
        $p.WaitForExit()
        if ($p.ExitCode -ne 0 -or !($stdout.Result.Length+$stderr.Result.Length)) { throw "Invalid $arm $task sample" }
        [pscustomobject]@{arm=$arm; task=$task; sampledCpuMs=$totalCpu; peakWorkingSetBytes=$peak}
      } finally { $p.Dispose() }
    }
  }
}
[pscustomobject]@{scope='Per-process Windows high-water working set and CPU observed every 2 ms. Descendants excluded. Sampled lower bounds.';rows=@($rows)} | ConvertTo-Json -Depth 3 | Set-Content -Encoding utf8NoBOM "$env:RUNNER_TEMP/resources-windows.json"
