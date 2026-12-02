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

/**
 * Redacts common credentials from a complete in-memory value such as a command
 * argument or a short metadata field.
 */
export function redactSensitiveText(value: string): string {
  return value
    .replace(/AKIA[0-9A-Z]{16}/g, "[REDACTED]")
    .replace(/\bgh[pousr]_[A-Za-z0-9_]{20,}\b/g, "[REDACTED]")
    .replace(/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}\b/g, "[REDACTED]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED]")
    .replace(/((?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)[=:]\s*)[^\s&]+/gi, "$1[REDACTED]")
    .replace(/([a-z][a-z0-9+.-]*:\/\/[^:\s/]+:)[^@\s/]+@/gi, "$1[REDACTED]@")
    .replace(
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/g,
      "[REDACTED PRIVATE KEY]",
    );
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
