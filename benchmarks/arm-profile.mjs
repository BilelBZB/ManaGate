/**
 * Isolated agent client profiles for the R3 arms (docs/r2c/BENCH_AGENT_R3.md).
 *
 * Writes, inside <out> only, a Codex home (`config.toml`) and a Claude project MCP file
 * (`.mcp.json`) declaring exactly the MCP servers of one arm, plus `env.json` with the variables
 * the session must be started with (CODEX_HOME, MANA_HOME, MANA_BENCH_ARM, MANA_BENCH_CLI).
 * Nothing is written to the user's real Codex or Claude configuration and no agent is started.
 *
 *   A, B, M, H  no MCP server (B: RTK on the shell, set up by the RTK harness)
 *   C–F         the Rust launcher `mana mcp` (D–F differ by the Mana Gate features enabled in
 *               MANA_HOME, not by the client profile)
 *   G           Context Mode only: `<node> <context-mode>/server.mjs --agent codex`, with its data,
 *               HOME and USERPROFILE inside <out>
 *
 * Usage: node benchmarks/arm-profile.mjs <arm> <out> --mana=<launcher>
 *          [--context-mode=<unpacked package dir> --context-node=<node >= 24>]
 */
import fs from "node:fs";
import path from "node:path";

const [arm, outArg] = process.argv.slice(2);
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
if (!["A", "B", "C", "D", "E", "F", "G", "M", "H"].includes(arm) || !outArg) throw Error("Usage: arm-profile.mjs <A-G|M|H> <out> --mana=<launcher> [--context-mode=<dir> --context-node=<node>]");
const out = path.resolve(outArg);
if (fs.existsSync(out) && fs.readdirSync(out).length) throw Error(`Refusing to write into a non-empty directory: ${out}`);
const mana = option("mana") && path.resolve(option("mana"));
if (!mana || !fs.existsSync(mana)) throw Error("--mana=<native launcher> is required");
const codexHome = path.join(out, "codex-home"), manaHome = path.join(out, "mana-home");
fs.mkdirSync(codexHome, {recursive: true});
fs.mkdirSync(manaHome, {recursive: true});

const servers = {};
const env = {CODEX_HOME: codexHome, MANA_HOME: manaHome, MANA_BENCH_ARM: arm};
if (["C", "D", "E", "F"].includes(arm)) {
  servers.mana = {command: mana, args: ["mcp"], env: {MANA_HOME: manaHome}};
  env.MANA_BENCH_CLI = mana;
}
if (arm === "G") {
  const cm = option("context-mode") && path.resolve(option("context-mode"));
  const node = option("context-node") && path.resolve(option("context-node"));
  if (!cm || !fs.existsSync(path.join(cm, "server.mjs"))) throw Error("Arm G needs --context-mode=<dir containing server.mjs>");
  if (!node || !fs.existsSync(node)) throw Error("Arm G needs --context-node=<node executable, >= 24>");
  const data = path.join(out, "context-mode");
  fs.mkdirSync(data, {recursive: true});
  servers["context-mode"] = {command: node, args: [path.join(cm, "server.mjs"), "--agent", "codex"],
    env: {CONTEXT_MODE_DATA_DIR: data, HOME: data, USERPROFILE: data}};
}
const toml = (v) => JSON.stringify(v);
const config = ["# Mana Gate R3 isolated profile — arm " + arm, ""];
for (const [name, s] of Object.entries(servers)) {
  config.push(`[mcp_servers.${toml(name)}]`, `command = ${toml(s.command)}`, `args = [${s.args.map(toml).join(", ")}]`);
  config.push(`env = { ${Object.entries(s.env).map(([k, v]) => `${k} = ${toml(v)}`).join(", ")} }`, "");
}
fs.writeFileSync(path.join(codexHome, "config.toml"), config.join("\n"));
fs.writeFileSync(path.join(out, ".mcp.json"), JSON.stringify({mcpServers: servers}, null, 2) + "\n");
fs.writeFileSync(path.join(out, "env.json"), JSON.stringify(env, null, 2) + "\n");
console.log(JSON.stringify({arm, out, servers: Object.keys(servers), env}));
