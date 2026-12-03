param([Parameter(Mandatory=$true)][string]$RunDirectory,[string]$Model='gpt-6.2-sol')
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
node (Join-Path $root 'benchmarks/prepare-diagnostic-pilot.mjs') $RunDirectory
if ($LASTEXITCODE -ne 0) { throw 'Pilot preparation failed' }
$fixtureDir = (Resolve-Path $RunDirectory).Path
$results = Join-Path $fixtureDir 'runs.jsonl'
foreach ($sequence in @('ABC','BCA','CAB')) {
  foreach ($arm in $sequence.ToCharArray()) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $events = Get-Content -Raw -Encoding UTF8 (Join-Path $fixtureDir "$arm.txt") | codex.cmd exec --ignore-user-config --ephemeral --skip-git-repo-check -s read-only -C $fixtureDir --json -m $Model -c 'model_reasoning_effort="low"' -
    if ($LASTEXITCODE -ne 0) { throw "Codex failed for condition $arm" }
    $rows = @($events | ForEach-Object { ConvertFrom-Json $_ })
    $completed = @($rows | Where-Object type -eq 'turn.completed')
    if ($completed.Count -ne 1 -or $null -eq $completed[0].usage.input_tokens) { throw 'Missing usage' }
    $messages = @($rows | Where-Object { $_.type -eq 'item.completed' -and $_.item.type -eq 'agent_message' })
    $toolEvents = @($rows | Where-Object { $_.type -eq 'item.completed' -and $_.item.type -in @('command_execution','mcp_tool_call','web_search') })
    $answer = if ($messages.Count) { $messages[-1].item.text.Trim() } else { '' }
    $row = [ordered]@{task='sqlstate-constraint'; condition=[string]$arm; model=$Model; effort='low'; success=($answer -ceq '23505 invoice_fixture_pk'); toolCalls=$toolEvents.Count; wallMs=$clock.ElapsedMilliseconds; usage=$completed[0].usage }
    $json = ConvertTo-Json $row -Compress -Depth 5
    [IO.File]::AppendAllText($results,$json+[Environment]::NewLine,[Text.UTF8Encoding]::new($false))
    $json
  }
}
