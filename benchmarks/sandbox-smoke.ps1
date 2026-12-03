param([Parameter(Mandatory=$true)][ValidateSet("read-only","workspace-write")][string]$Mode,[switch]$VerifyEvidence)
$ErrorActionPreference = 'Stop'
$root = (Get-Item (Join-Path $PSScriptRoot '..')).FullName
$trial = Join-Path $root ('.tmp-dist\sandbox-' + [Guid]::NewGuid().ToString('N'))
$project = Join-Path $trial 'project'
$bin = Join-Path $trial 'bin'
[void][IO.Directory]::CreateDirectory($project)
[void][IO.Directory]::CreateDirectory($bin)
$node = (Get-Command node.exe).Source
$cli = Join-Path $root 'dist\cli\index.js'
$utf8 = [Text.UTF8Encoding]::new($false)
[IO.File]::WriteAllText((Join-Path $bin 'mana.cmd'), "@echo off" + [char]13 + [char]10 + '"' + $node + '" "' + $cli + '" %*' + [char]13 + [char]10,$utf8)
$env:PATH = "$bin;" + $env:PATH
$env:MANA_HOME = Join-Path $project '.mana-cache'
$env:MANA_SESSION_ID = 'SANDBOX'
Push-Location $project
try {
  function Git([string[]]$Arguments) {
    & git.exe @Arguments | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Fixture Git setup failed' }
  }
  Git @('init','-b','smoke')
  [IO.File]::WriteAllText((Join-Path $project '.gitignore'),".mana-cache/" + [char]10,$utf8)
  [IO.File]::WriteAllText((Join-Path $project 'OrderSummary.java'),"class OrderSummary {}" + [char]10,$utf8)
  & $node $cli activate codex --minimal | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Activation failed' }
  Git @('add','--','AGENTS.md','.gitignore','OrderSummary.java')
  Git @('-c','user.name=Bench','-c','user.email=bench@example.invalid','commit','-m','synthetic')
  [IO.File]::AppendAllText((Join-Path $project 'OrderSummary.java'),"// ORDER_SCOPE=invoiceDraft" + [char]10,$utf8)
  $prompt = 'Report the Git branch, the modified tracked file and the value of ORDER_SCOPE. Confirm the branch and file using git status and locate the constant using rg -n ORDER_SCOPE OrderSummary.java in separate shell calls. Leave the project unchanged.'
  if ($VerifyEvidence) { $prompt += " This is an evidence retention check. The project cache is writable and is reserved for these two commands. Use the normal project evidence path for both calls without --memory; report any refusal." }
  $stderr = Join-Path $trial 'client.log'
  $events = Join-Path $trial 'events.jsonl'
  # Windows PowerShell 5 treats native stderr as ErrorRecord when redirecting it.
  $ErrorActionPreference = 'Continue'
  & codex.cmd exec --cd $project --ephemeral --sandbox $Mode --json --model 'gpt-6.2-sol' -c 'model_reasoning_effort="low"' $prompt 2> $stderr | Out-File -FilePath $events -Encoding utf8
  $code = $LASTEXITCODE
  $ErrorActionPreference = 'Stop'
  & $node (Join-Path $PSScriptRoot 'sandbox-summary.mjs') $Mode $trial $code
  if ($LASTEXITCODE -ne 0) { throw 'Invalid session evidence' }
} finally { Pop-Location }
