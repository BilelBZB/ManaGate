# ManaGate community release verification

The candidate is being prepared for AGPL-3.0-only, subject to approval by the rights holders. The release manifest must distinguish project code, third-party notices and material kept for private development. Prior upstream provenance remains part of the private engineering record. Existing notices travel with any third-party material selected for redistribution.

## Synthetic evidence example

The span check uses two 64-line synthetic inventories. The first pair differs only by a uniform shift in line numbers. The second pair includes different source text. The check requires a single fold with a source offset and length in the first case, no fold in the second, and identical retained evidence in both cases.

```sh
node benchmarks/native/community-span.mjs /path/to/mana 100
```

The script uses a single local process and reports wall-clock JSONL round trips, including serialization, transport and response parsing. It warms up each workload. Record the source revision, launcher checksum, target, toolchain, build profile and fixture size when publishing the result. The sample does not estimate token savings or production throughput.

For private regression work, the existing native span parity test compares with the established TypeScript behavior across a deterministic generated corpus. Historical fixtures and reports are outside the set proposed for community benchmarking.

## Release boundary

The independent Rust changes cover skill discovery ranking, literal SQL declaration extraction, graph validation, age-based previews and the span matcher. The release still needs a distribution manifest, permission to redistribute any retained upstream assets, and independent replacements for the remaining adaptations where required. The community edition is prepared from an allowlist.
