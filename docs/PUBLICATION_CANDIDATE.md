# ManaGate — private release preparation

The independent rewrite is a concurrent development task. Do not change or merge it from this security branch. The inspected private default branch still contains third-party source snapshots, attribution and vendored material. The owner's independent implementation goal is not proof of the final code's provenance.

A reviewed file allowlist is intentionally absent until the rewrite is finalized. publication/files.example.json is an empty template and cannot authorize export. The public README, contributing and security files are neutral drafts. After selecting the final commit, inspect all source, fixtures, imported code, notices, generated assets and licences. Preserve legally required attribution and exclude unnecessary historical material from a new public distribution repository.

The exporter passed 12 synthetic Git tests. Run the exact local qualification and real Gitleaks before publication. Keep Actions disabled, no provider calls, no remote hosted build. No licence is granted and no public publication is authorized here.
