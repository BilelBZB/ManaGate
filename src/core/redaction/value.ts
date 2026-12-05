import {redactPrivateKeys} from "./private-key.js";

const SENSITIVE_VALUE_FLAGS = new Set([
  "--password",
  "--passwd",
  "--secret",
  "--token",
  "--access-token",
  "--auth-token",
  "--api-key",
  "--apikey",
  "--client-secret",
]);

/** Field names whose JSON member holds a credential. */
const SECRET_NAMES = String.raw`password|passwd|pwd|secret|client[_-]?secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|access[_-]?key`;

/**
 * Rules applied to a complete value, in order.
 *
 * `requires` is a cheap substring prefilter, matched **case-insensitively**, because the rules
 * themselves are: a case-sensitive prefilter let `authorization: basic …` in lower case through
 * TypeScript while Rust, which runs every rule unconditionally, still masked it.
 *
 * `benchmarks/native/export-policy.mjs` compiles this list into the policy the Rust engine embeds,
 * so a rule added here reaches both engines, and `benchmarks/native/parity.mjs` fails if the native
 * binary no longer carries exactly this list. PEM private keys are deliberately **not** a rule: a
 * regular expression matching from a marker to the next END swallows whatever stands between a
 * quoted marker and a real key further down, so `redactPrivateKeys` decides instead.
 */
export const credentialRules:{pattern:RegExp;replacement:string;requires?:string}[]=[
  {pattern:/AKIA[0-9A-Z]{16}/g,replacement:"[REDACTED]"},
  {pattern:/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,replacement:"[REDACTED]"},
  {pattern:/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,replacement:"[REDACTED]"},
  {pattern:/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,replacement:"Bearer [REDACTED]"},
  {pattern:/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,replacement:"[REDACTED]"},
  {pattern:/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]\s*)[^\s&]+/gi,replacement:"$1[REDACTED]"},
  {pattern:/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s/]+@/gi,replacement:"$1[REDACTED]@",requires:"://"},
  // JSON members such as "password": "…". The name=value rule above needs [=:] right after the
  // name. The closing quote is optional and newlines are excluded from the value, so a stream cut
  // mid-member masks to the end of the line instead of leaving the secret in clear text.
  {pattern:new RegExp(String.raw`("(?:${SECRET_NAMES})"\s*:\s*")(?:[^"\\\n]|\\.)*("?)`,"gi"),replacement:'$1[REDACTED]$2',requires:'"'},
  {pattern:/(\bAuthorization:\s*Basic\s+)[A-Za-z0-9+/]{8,}={0,2}/gi,replacement:"$1[REDACTED]",requires:"Basic"},
  {pattern:/\bxox[abposr]-[A-Za-z0-9-]{10,}/g,replacement:"[REDACTED]",requires:"xox"},
  {pattern:/\bAIza[0-9A-Za-z_-]{35}\b/g,replacement:"[REDACTED]",requires:"AIza"},
];

/**
 * Redacts common credentials from a complete in-memory value such as a command
 * argument or a short metadata field.
 *
 * Private keys are masked by the shared state machine rather than by a rule, so a marker quoted in
 * a diagnostic keeps the text that follows it and an interrupted key is still masked. The result
 * matches `filters::redact` in Rust, which applies the same policy and the same state machine.
 */
export function redactSensitiveText(value: string): string {
  try{
    for(const {pattern,replacement,requires} of credentialRules){
      if(!requires||value.toLowerCase().includes(requires.toLowerCase()))value=value.replace(pattern,replacement);
    }
    return redactPrivateKeys(value);
  }catch{
    throw new Error("Output redaction failed");
  }
}
/**
 * Redacts an argv vector while preserving its shape for debugging metadata.
 *
 * Some CLIs pass credentials as a separate value (`--password secret`), which
 * cannot be detected by redacting each argument independently. This helper uses
 * the preceding flag as context without broadly treating ambiguous short flags
 * such as `-p` as secrets.
 */
export function redactCommandArgs(args: readonly string[]): string[] {
  const output: string[] = [];
  let redactNext = false;

  for (const arg of args) {
    if (redactNext) {
      output.push("[REDACTED]");
      redactNext = false;
      continue;
    }

    const normalized = arg.toLowerCase();
    if (SENSITIVE_VALUE_FLAGS.has(normalized)) {
      output.push(arg);
      redactNext = true;
      continue;
    }

    output.push(redactSensitiveText(arg));
  }

  return output;
}
