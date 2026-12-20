import { DEFAULT_LANGUAGE, getTranslations } from "@/lib/i18n";
import type { Language, ProviderProtocol, SecretFinding } from "@/types";

const SECRET_PATTERNS: Array<{ rule: string; prefix: string }> = [
  { rule: "OpenAI / API key", prefix: "sk-" },
  { rule: "GitHub token", prefix: "ghp_" },
  { rule: "Google API key", prefix: "AIza" },
  { rule: "AWS Access Key", prefix: "AKIA" },
  { rule: "Private key PEM", prefix: "-----BEGIN " },
];

/** Scansione euristica client-side (allineata a `src-tauri/src/context/mod.rs`). */
export function scanSecretsLocal(text: string): SecretFinding[] {
  const findings: SecretFinding[] = [];
  for (const { rule, prefix } of SECRET_PATTERNS) {
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(prefix, from);
      if (idx === -1) break;
      let end = text.length;
      for (let i = idx; i < text.length; i++) {
        const ch = text[i];
        if (
          ch === " " ||
          ch === "\n" ||
          ch === "\r" ||
          ch === "\t" ||
          ch === '"' ||
          ch === "'" ||
          ch === "," ||
          ch === ";"
        ) {
          end = i;
          break;
        }
      }
      const token = text.slice(idx, end);
      if (token.length >= 12 || prefix === "-----BEGIN ") {
        const preview =
          token.length > 8
            ? `${token.slice(0, 4)}…${token.slice(-4)}`
            : "***";
        findings.push({ rule, preview, start: idx, end });
      }
      from = Math.max(end, idx + prefix.length);
    }
  }
  return findings;
}

/** Sostituisce tutti i token rilevati con `[REDACTED]`. */
export function redactSecrets(text: string, findings: SecretFinding[]): string {
  if (findings.length === 0) return text;
  const sorted = [...findings].sort((a, b) => b.start - a.start);
  let out = text;
  for (const f of sorted) {
    out = `${out.slice(0, f.start)}[REDACTED]${out.slice(f.end)}`;
  }
  return out;
}

/**
 * Valida il `baseUrl` di un provider custom secondo gli invarianti di `roomie`.
 * Per `@ai-sdk/anthropic` (`anthropic-compatible`) deve terminare con `/v1` e NON contenere `/messages`.
 */
export function validateProviderBaseUrl(
  protocol: ProviderProtocol,
  baseUrl: string,
  language: Language = DEFAULT_LANGUAGE,
): string | null {
  const { security } = getTranslations(language);
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("http://") && !trimmed.startsWith("https://")) {
    return security.baseUrlSchemeError;
  }
  if (protocol === "anthropic-compatible") {
    if (trimmed.includes("/messages")) {
      return security.anthropicNoMessagesError;
    }
    if (!trimmed.endsWith("/v1")) {
      return security.anthropicMustEndV1Error;
    }
  }
  return null;
}

export function buildProviderEnvVarName(providerId: string): string {
  const sanitized = providerId.replace(/[^a-zA-Z0-9]/g, "_").toUpperCase();
  return `ROOMIE_PROVIDER_KEY_${sanitized}`;
}
