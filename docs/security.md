# Mana Gate security model

Mana Gate reduces developer-tool output, but it is **not a sandbox**.

## MCP execution boundary

A coding agent may normally execute shell commands inside its own approval/sandbox layer. A separately launched MCP server does not automatically inherit that protection. For that reason Mana Gate v0.1:

- classifies commands as `NORMAL`, `SENSITIVE`, `DESTRUCTIVE`, `INTERACTIVE` or `STREAMING`;
- refuses `DESTRUCTIVE`, `SENSITIVE`, `INTERACTIVE` and `STREAMING` commands over MCP;
- uses a narrow allow-list for MCP execution;
- sends refused commands back to the coding agent's normal shell path;
- never treats the allow-list itself as a security sandbox.

**Important:** build tools such as Maven can execute project code and plugins. Allow-listing `mvn test` reduces accidental command exposure but does not isolate an untrusted repository. Run Mana's MCP server only in workspaces you trust, or inside an external sandbox/container supplied by your environment.

## Secret storage

Command output is redacted before it is persisted. The streaming redactor retains overlap across chunks and uses a private-key state machine so credentials split across stream boundaries are not silently leaked.

Command arguments stored in metadata are redacted as well, including common database URI credentials.

The v0.1 policy intentionally stores **redacted RAW**, not an unredacted duplicate.

## RAW retrieval

The agent-facing API exposes targeted `grep` and `around` retrieval. Unbounded raw dumping is intentionally absent from MCP. Full raw access remains a human/debug CLI operation.
