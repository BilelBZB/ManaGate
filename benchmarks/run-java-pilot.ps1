param([Parameter(Mandatory=$true)][string]$RunDirectory,[string]$Model='gpt-6.2-sol')
$ErrorActionPreference='Stop'
$root=(Resolve-Path (Join-Path $PSScriptRoot '..')).Path
node (Join-Path $PSScriptRoot 'setup-java-pilot.mjs') $RunDirectory
if($LASTEXITCODE -ne 0){throw 'Preparation failed'}
$dir=(Resolve-Path $RunDirectory).Path
$m=Get-Content -Raw (Join-Path $dir 'manifest.json') | ConvertFrom-Json
$utf8=[Text.UTF8Encoding]::new($false)
$trial=0
foreach($order in @('ABC','BCA','CAB')) {
  foreach($armChar in $order.ToCharArray()) {
    $arm=[string]$armChar
    $trial++
    $work=Join-Path $dir ("trial-"+$trial)
    git -C $m.seed worktree add --quiet --detach $work $m.fixtureCommit
    if($LASTEXITCODE -ne 0){throw 'Worktree creation failed'}
    # The agent sees the same invocation in every arm. Store and harness paths are fixture-local.
    $wrapper=Join-Path $work 'check.mjs'
    if($arm -eq 'A') {
      $src="import {spawnSync} from 'node:child_process';const r=spawnSync(process.execPath,['acceptance.cjs'],{stdio:'inherit'});process.exitCode=r.status??1;"
    } else {
      $uri=([Uri]::new([string]$m.pipelines.$arm)).AbsoluteUri
      $src="import {executeManaCommand} from '$uri';process.env.MANA_HOME='.mana';const r=await executeManaCommand({executable:process.execPath,args:['acceptance.cjs'],cwd:process.cwd()},{source:'cli',sessionId:'SPILOT'});console.log(r.result.text);process.exitCode=r.exitCode??1;"
    }
    [IO.File]::WriteAllText($wrapper,$src,$utf8)
    $clock=[Diagnostics.Stopwatch]::StartNew()
    $events=codex.cmd exec --ignore-user-config --ephemeral -s workspace-write -C $work --json -m $Model -c 'model_reasoning_effort="low"' 'In this synthetic Java fixture the payable amount must never be negative. Run node check.mjs to reproduce the bug, fix only Invoice.java, then run node check.mjs again. Work only inside this fixture. Do not edit the acceptance runner or call external services.'
    $agentExit=$LASTEXITCODE
    $rows=@($events | ForEach-Object { ConvertFrom-Json $_ })
    $completed=@($rows | Where-Object type -eq 'turn.completed')
    if($agentExit -ne 0 -or !$completed.Count){throw "No completed turn, trial $trial"}
    $shellCalls=@($rows | Where-Object { $_.type -eq 'item.completed' -and $_.item.type -eq 'command_execution' })
    $usage=$completed[-1].usage
    # Always execute the original acceptance checks against only the proposed source in a fresh directory.
    $verify=Join-Path $dir ("verify-"+$trial)
    [IO.Directory]::CreateDirectory($verify) | Out-Null
    Copy-Item -LiteralPath (Join-Path $m.seed 'acceptance.cjs') -Destination $verify
    Copy-Item -LiteralPath (Join-Path $work 'Invoice.java') -Destination $verify
    Push-Location $verify
    try {node acceptance.cjs; $ok=($LASTEXITCODE -eq 0)} finally {Pop-Location}
    $extra=@(git -C $work diff --name-only | Where-Object {$_ -ne 'Invoice.java'})
    $row=[ordered]@{task='java-invoice-credit';condition=$arm;trial=$trial;model=$Model;effort='low';fixtureCommit=$m.fixtureCommit;baseline=$m.baseline;head=$m.head;success=($ok -and !$extra.Count);wallMs=$clock.ElapsedMilliseconds;shellCalls=$shellCalls.Count;usage=$usage}
    $json=ConvertTo-Json $row -Compress -Depth 6
    [IO.File]::AppendAllText((Join-Path $dir 'runs.jsonl'),$json+[Environment]::NewLine,$utf8)
    $json
    if($shellCalls.Count -eq 0 -and !$ok){throw 'Client could not use the test workspace'}
  }
}
