# Mana Gate benchmark protocol

Mana Gate is successful only if it lowers useful context cost **without increasing the number of model turns**.

## Fixture truth harness

Each deterministic reducer fixture is a directory:

```text
benchmarks/fixtures/<fixture>/
├── fixture.yaml
├── raw.stdout
├── raw.stderr
├── exit_code
├── critical.yaml
└── workspace/            # optional structured reports
```

`critical.yaml` declares evidence that must survive reduction and claims that must never appear.

Example:

```yaml
must_include:
  - "OrderSchedulerTest.shouldNotDoubleExecute"
  - "OrderSchedulerTest.java:184"

# Optional JavaScript-regex strings for variable evidence.
must_match:
  - "OrderSchedulerTest\\.java:\\d+"

must_not_claim:
  - "PASS"

must_not_match:
  - "BUILD SUCCESS"
```

CI fails when critical recall is below 99% or when identifier-like values appear in the reduced result without evidence in RAW/structured reports.

## Real agent A/B benchmark

The final product benchmark must use 5–8 closed, scriptable tasks on a real repository. Each task must have a machine-verifiable completion criterion.

Run each task 3–5 times per condition:

1. agent baseline without Mana;
2. same agent/model/version with Mana.

Keep model, agent version, temperature/effort and task starting commit fixed. Compare medians rather than individual runs.

Measure:

- task success;
- model turns;
- provider-reported input/output tokens;
- Mana output-token estimates;
- Mana retrieval rate;
- Mana coverage;
- wall-clock latency.

A token reduction accompanied by more model turns is considered a failed optimization.

## Agent-run record format

The repeated A/B benchmark can be stored as JSONL and summarized with:

```bash
npm run bench:agent -- benchmarks/agent-runs.jsonl
```

Each line uses this shape:

```json
{"task":"scheduler-fix-01","condition":"baseline","success":true,"modelTurns":12,"inputTokens":42000,"outputTokens":3500,"wallMs":180000}
{"task":"scheduler-fix-01","condition":"mana","success":true,"modelTurns":10,"inputTokens":31000,"outputTokens":2900,"wallMs":165000,"retrievalRate":12.5,"coverage":94.0}
```

The summarizer requires at least three repetitions per task and condition and compares medians rather than single runs.
