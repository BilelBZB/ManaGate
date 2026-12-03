param(
  [Parameter(Mandatory=$true)][string]$Repository,
  [Parameter(Mandatory=$true)][string]$Rtk
)
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$fixture = (Resolve-Path -LiteralPath $Repository).Path
if (!(Test-Path -LiteralPath (Join-Path $fixture 'generated-119.sql'))) { throw 'Expected the synthetic git-status-reference fixture' }
$storeDir = Join-Path $root ('.tmp-dist/resources-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($storeDir)
$cli = Join-Path $root 'dist/cli/index.js'
$bins = @{native=(Get-Command git.exe).Source; rtk=(Resolve-Path -LiteralPath $Rtk).Path; mana=(Get-Command node.exe).Source}
$argsByArm = @{native='status --untracked-files=all'; rtk='git status --untracked-files=all'; mana=('"'+$cli+'" reduce -- git status --untracked-files=all')}
$rows = foreach ($order in 'native rtk mana','rtk mana native','mana native rtk') {
  foreach ($arm in $order.Split(' ')) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = $bins[$arm]
    $start.Arguments = $argsByArm[$arm]
    $start.WorkingDirectory = $fixture
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.RedirectStandardError = $true
    $start.EnvironmentVariables['GIT_CONFIG_COUNT'] = '1'
    $start.EnvironmentVariables['GIT_CONFIG_KEY_0'] = 'safe.directory'
    $start.EnvironmentVariables['GIT_CONFIG_VALUE_0'] = $fixture.Replace('\','/')
    $start.EnvironmentVariables['MANA_HOME'] = $storeDir
    $start.EnvironmentVariables['MANA_SESSION_ID'] = 'GITRES'
    $start.EnvironmentVariables['CLAUDE_CONFIG_DIR'] = $storeDir
    $start.EnvironmentVariables['RTK_DB_PATH'] = Join-Path $storeDir 'history.db'
    $start.EnvironmentVariables['RTK_RECALL_DB'] = Join-Path $storeDir 'recall.db'
    $watch = [Diagnostics.Stopwatch]::StartNew()
    $p = [Diagnostics.Process]::Start($start)
    try {
      $stdout = $p.StandardOutput.ReadToEndAsync()
      $stderr = $p.StandardError.ReadToEndAsync()
      $peak = 0L
      $cpu = 0.0
      while (!$p.HasExited) {
        $p.Refresh()
        try {
          $peak = [Math]::Max($peak,$p.PeakWorkingSet64)
          $cpu = [Math]::Max($cpu,$p.TotalProcessorTime.TotalMilliseconds)
        } catch [InvalidOperationException] { }
        [Threading.Thread]::Sleep(5)
      }
      $p.WaitForExit()
      $watch.Stop()
      if ($p.ExitCode -ne 0 -or !$stdout.Result.Contains('Invoice.java')) { throw "Synthetic check failed for $arm ($($p.ExitCode)): $($stderr.Result)" }
      [pscustomobject]@{arm=$arm;wallMs=$watch.ElapsedMilliseconds;sampledPeakWorkingSetBytes=$peak;sampledCpuMs=$cpu}
    } finally { $p.Dispose() }
  }
}
[pscustomobject]@{scope='Windows process only, excluding descendants. Sampling period 5 ms, CPU and peak are lower bounds.';rows=@($rows)} | ConvertTo-Json -Depth 3
