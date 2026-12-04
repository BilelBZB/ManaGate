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

export const credentialRules:{pattern:RegExp;replacement:string;requires?:string}[]=[
  {pattern:/AKIA[0-9A-Z]{16}/g,replacement:"[REDACTED]"},
  {pattern:/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g,replacement:"[REDACTED]"},
  {pattern:/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g,replacement:"[REDACTED]"},
  {pattern:/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi,replacement:"Bearer [REDACTED]"},
  {pattern:/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,replacement:"[REDACTED]"},
  {pattern:/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]\s*)[^\s&]+/gi,replacement:"$1[REDACTED]"},
  {pattern:/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s/]+@/gi,replacement:"$1[REDACTED]@",requires:"://"},
  // Every PEM private-key flavour: plain, RSA, EC, OPENSSH, DSA, ENCRYPTED, PGP … KEY [BLOCK].
  {pattern:/-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/g,replacement:"[REDACTED PRIVATE KEY]",requires:"-----BEGIN"},
  // JSON members such as "password": "…". The label rule above needs [=:] directly after the name.
  {pattern:/("(?:password|passwd|pwd|secret|client[_-]?secret|token|access[_-]?token|refresh[_-]?token|api[_-]?key|access[_-]?key)"\s*:\s*")(?:[^"\\]|\\.)*"/gi,replacement:"$1[REDACTED]\"",requires:"\""},
  {pattern:/(\bAuthorization:\s*Basic\s+)[A-Za-z0-9+/]{8,}={0,2}/gi,replacement:"$1[REDACTED]",requires:"Basic"},
  {pattern:/\bxox[abposr]-[A-Za-z0-9-]{10,}/g,replacement:"[REDACTED]",requires:"xox"},
  {pattern:/\bAIza[0-9A-Za-z_-]{35}\b/g,replacement:"[REDACTED]",requires:"AIza"},
];

/**
 * Redacts common credentials from a complete in-memory value such as a command
 * argument or a short metadata field.
 */
export function redactSensitiveText(value: string): string {
  for(const {pattern,replacement,requires} of credentialRules){
    if(!requires||value.includes(requires))value=value.replace(pattern,replacement);
  }
  return value;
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
