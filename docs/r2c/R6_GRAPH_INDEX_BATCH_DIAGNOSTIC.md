# R6 — Graph index parameters and bounded batch diagnostics (2026-12-09)

Parent published as `f7f7fd2e269e8bacd95d6b243df2668452329a50`, source tree `0d6d10db04a8520f63517c1e933003ff2258a853`. Follow-up to Windows debug qualification of `19ff59d`; no Windows test rerun in this lot.

## Semantic correction

Oxc has no lexical binding for an index signature parameter. For a primitive key and an exact direct `typeof parameter` value annotation, add the query token to that signature parameter's own identity, removing that exact token from any outer lexical binding (and unshadowed `undefined` references). Never merge different signatures or all occurrences of the same name. Non-direct/generic/opaque shapes remain conservative. The two fixed current positions are `src/index-parameter.ts:5:35` and `:5:69`, now mandatory in the existing rules contract. The original fixture contents and all prior mandatory positions are unchanged. Independent composite workspace includes outer homonyms, two signatures, unrelated type queries and `undefined`.

## Optional diagnostic acceleration

`graph-impact-rules-contract.mjs <mana> --batch-diagnostic` and `graph-impact-parity.mjs <mana> <git-corpus> <samples> --batch-diagnostic` reuse a snapshot of the actual native resolver and actual TypeScript language service. No change to source visibility, reference formatting, semantic comparisons, required positions or strict parity verdict. The ordinary subprocess-per-position path remains default. The opt-in mode is labelled `batch-diagnostic` in the receipt and is NOT a replacement for end-to-end CLI, packaging, security, or reference-platform tests.

Native `internal graph-impact-batch` is explicitly gated by `MANA_IMPACT_BATCH=1` and uses the existing admitted source snapshot and workspace budget; input 2 MiB, at most 2,048 queries, output 32 MiB. The harness requires a clean Git corpus, verifies tree and cleanliness before/after, uses separate synthetic homes, validates every response via `impactResult`, and checks up to 16 evenly spaced positions through each ordinary CLI. Unrecognized errors, invalid response counts, timeouts, changed trees and any sample mismatch fail the diagnostic. This is snapshot-based; do not use on an active or changing worktree. No external API or provider call.

## Results

Local Linux development build (Rust 1.97.0, Node 22.23.5, locked/offline/prebuilt, `--ignore-rust-version`, development package overrides opt-level=0/codegen-units=16). Not the Windows 1.100.1 reference release.

| Corpus | Identical oracle answers | Additional native refusals | Divergences | Obligations |
|---|---:|---:|---:|---:|
| Frozen 617 positions | 584/584 | 0 | 0 | 93/93 |
| Current 1152 positions | 1057/1111 | 54 | 0 | 201/201 |

All 22 historical fixture blob identities were checked against GitHub and the reconstructed tree equals `14c5e8744c492a2ab49d732025d35cefb8a7c5d3`. Compared the previous and current refusal sets: precisely the two index parameter positions resolved, no new refusals. Batch timings from the first Linux development run: current 1,061 ms + 11,002 ms for 16 cross-checks per engine; frozen 641 ms + 10,834 ms for cross-checks. This is not an end-to-end speed comparison on Windows nor the R6 final A/B/C/D benchmark. The 54 remaining current gaps and the 11 previously measured real-corpus gaps are NOT closed. Do not waive strict coverage; a passing mandatory-position contract is distinct from full parity.

Windows release still blocked by disk (<25 GiB on C: at last report). No cleanup, provider call, main/Claude change, real store modification or workflow. Continue from published branch; retain the earlier receipts and compare only affected contracts in debug when appropriate. Keep the final reference-platform and full package checks for a frozen qualified candidate.
