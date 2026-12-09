# ManaGate — private community release gate, 2026-12-09

## Decisions and boundaries

The owner requests a genuinely open-source community edition of an independently implemented product, with AGPL-3.0-only proposed but not yet granted. Pandora is a future project intended to use ManaGate; no claim of measured Pandora savings or adoption. Keep the existing private development history and private attribution records. A new implementation is not a legal clean-room certification. Do not remove any attribution that remains required.

The base is PR #8 at 808a4c4425a71b0d1a86d6bf93a417e4705feabd. This branch is a private stacked candidate; do not merge or publish it without full qualification. Earlier Windows results (78 Rust tests, one ignored, 2,005 parity cases) refer to that base, not these new commits. The owner previously confirmed Actions disabled; no executable workflow exists in this branch. No hosted job or provider call was requested.

## Completed technical changes in this candidate

| Scope | New behavior | Actual verification here | Still required |
|---|---|---|---|
| Preview, native and TS | Exact redundant suffix; retain every distinct bounded line | ES2023 targeted compilation and 18 explicit + 5,000 generated TypeScript cases | Rust, delivery parity, measured costs and critical fixtures |
| Bridge Markdown, native and TS | Standard JSON metadata in YAML front matter; legacy imports remain | ES2023 targeted helper compilation; 1,014 JSON and independent PyYAML round trips | Full project yaml/yaml-rust2 tests and mission parity |
| Maven projection | Closed list of progress messages, completed footer guard, keep unknown and diagnostic lines | JS behavioral prototype, 4 historical fixture pairs and 8 synthetic cases; historical expected lines retained in order | Actual Rust tests, native renderer/structured evidence parity and critical fixture tests |
| Node graph structure | Schema-driven validator with compatible diagnostics | ES2023 targeted compilation and 10,007 exact comparisons | Full project unit and native graph parity |

No full Rust build, full Node dependency install, real Gitleaks scan or Windows validation was performed in this environment. No claim that all performance targets or legal rights are satisfied. Maven old exact-output goldens are explicitly retained as an ordered evidence floor; new synthetic exact tests are added. Preview and Maven may keep more information than the old heuristics. The legacy RFC 1321 helper remains in the novelty module for compatibility, unused by the new preview.

## Verified additional provenance/release blockers

| Evidence on this branch | Classification / next action |
|---|---|
| references/internal/claude-code/budget-excerpt.ts and provenance.json | Historical source excerpt and declaration fingerprint manifest exist. Rights and incorporation have not been established. Do not distribute either file or any unreviewed derived code. No excerpt contents are reproduced in this report. |
| scripts/verify-context-source.mjs | Explicit verification of seven archived declarations; the current full check requires this historical material. Separate private historical qualification from the eventual public build; verify no implementation depends on the excerpt. |
| package.json files | Includes the internal provenance JSON, historical benchmark reports and upstream snapshot assets. A private package is not the Community release manifest. Exclude private evidence from the reviewed distribution, do not erase provenance. |
| scripts/package-native.mjs | The current native-only package explicitly bundles upstream catalogue/skill data and licence/notice files. Native-only does not by itself mean independently sourced. Separate private qualification packaging and reviewed community distribution. |
| src/core/state/hook-session.ts and native/src/session.rs | Both declare legacy ECC adaptation. Replace or establish rights; maintain workspace-scoped IDs and existing session compatibility. |
| src/core/context/span-dedup.ts and native/src/span_dedup.rs | Both explicitly declare a Headroom port. The earlier repeated-passage work does not establish that these files are fully replaced. Preserve diagnostics, exact span coordinates, pointer validity and prefix stability when reimplementing. |
| src/reducers/filter-data.ts and scripts/compile-filter-profiles.mjs | Generated pinned RTK profiles; native policy export also consumes them. Reauthor policy rules or establish permitted redistribution; do not simply remove notices. |
| src/reducers/liquibase/compact.ts, src/reducers/developer-tools.ts, native/src/developer.rs, native/src/filters.rs | RTK-derived rule/format references remain. Review each active rule and native counterpart. |
| src/core/tools/catalog.ts, native/src/catalog.rs | Parser adaptation and default upstream catalogue file remain. Separate independent parser from licensed data; maintain external catalog support, provenance, correct link validation and no API calls. |
| src/core/tools/skill-profiles.json, src/core/tools/skills.ts, native/src/skills.rs | Actual runtime reads bundled upstream skill documents. The rewritten ranking algorithm alone does not remove those data dependencies. Author original profiles/skills or establish redistribution and retain required notices. |
| native/vendor/bpe-openai/ | Vendored dependency and its licence/provenance are present. Review normal dependency compatibility separately; third-party dependencies may be permitted in an independent product. |
| benchmarks/native/fixtures/maven-lanes/ | Historical fixture metadata explicitly identifies RTK origin. Keep private for regression, or resolve redistribution rights; public tests must be buildable without private files. |
| Remaining native/Node files and build assets | This is a targeted inspection, not an exhaustive source-ownership review. All files in the exact distribution still need a positive reviewed classification. |

## Publication gates

- Merge only after local qualification of the stacked PR and reconciliation with concurrent changes. Keep PR #7 exporter work separate until integration is verified.
- Qualify the 13 occurrences in three files reported by Codex from the private redacted decision document. That document is not accessible here; do not infer names, values, legitimacy or need for rotation. Do not print secret values.
- Prepare the exact release file manifest only after reviewing all active code, dependencies, assets, binary build-time inputs, licence compatibility, generated artifacts and any copied/adapted portions. No generic exclusion of legally required notices.
- Run actual Gitleaks on the exact candidate and independent distribution, qualify local/history alerts, full local build/test/benchmark, verify Windows release artifacts, and record exact SHAs and results. No paid calls.
- New reviewed source distribution only; keep historical repositories private. The staging remains empty until these gates pass. Obtain owner approval of licence and public visibility. Do not claim a published project or adoption in the Anthropic application until true.

## Local resource constraints

The Windows host and its C:\tmp are not accessible from this session. Latest owner-supplied Codex report: 24.98 GiB free on C:, below the 30 GiB vigilance threshold. No new Windows clone, worktree, runtime, cache, database or cleanup was created. Only isolated synthetic TypeScript/Python tests in the ChatGPT Linux environment. Reuse an existing compatible local worktree for the final qualification; preserve all concurrent/private data. Do not prune or perform destructive cleanup.
