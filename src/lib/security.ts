import { DEFAULT_LANGUAGE, getTranslations } from "@/lib/i18n";
import type { Language, ProviderProtocol, SecretFinding } from "@/types";

const SECRET_PATTERNS: Array<{ rule: string; prefix: string }> = [
  { rule: "OpenAI / API key", prefix: "sk-" },
  { rule: "Stripe live key", prefix: "sk_live_" },
  { rule: "Stripe restricted key", prefix: "rk_live_" },
  { rule: "GitHub token", prefix: "ghp_" },
  { rule: "GitHub fine-grained token", prefix: "github_pat_" },
  { rule: "GitHub OAuth token", prefix: "gho_" },
  { rule: "GitHub user token", prefix: "ghu_" },
  { rule: "GitHub server token", prefix: "ghs_" },
  { rule: "Slack bot token", prefix: "xoxb-" },
  { rule: "Slack user token", prefix: "xoxp-" },
  { rule: "Slack app token", prefix: "xoxa-" },
  { rule: "Slack refresh token", prefix: "xoxr-" },
  { rule: "GitLab token", prefix: "glpat-" },
  { rule: "Hugging Face token", prefix: "hf_" },
  { rule: "npm token", prefix: "npm_" },
  { rule: "PyPI token", prefix: "pypi-" },
  { rule: "SendGrid API key", prefix: "SG." },
  { rule: "Google API key", prefix: "AIza" },
  { rule: "AWS Access Key", prefix: "AKIA" },
];

const SECRET_ENV_KEY_MARKERS = [
  "API_KEY",
  "SECRET",
  "TOKEN",
  "PASSWORD",
  "PASSWD",
  "PRIVATE_KEY",
  "ACCESS_KEY",
  "CLIENT_SECRET",
  "AUTH_KEY",
  "WEBHOOK_SECRET",
];

function isPlaceholderSecret(value: string): boolean {
  const lower = value.toLowerCase();
  if (value.includes("{env:") || value.includes("[REDACTED]")) {
    return true;
  }
  return (
    lower.startsWith("your_") ||
    lower.startsWith("your-") ||
    lower.startsWith("<") ||
    lower.includes("example") ||
    lower.includes("changeme") ||
    lower.includes("placeholder") ||
    lower.includes("replace_me") ||
    lower.includes("dummy") ||
    lower.includes("test-key")
  );
}

function shannonEntropy(value: string): number {
  if (!value) return 0;
  const counts = new Map<string, number>();
  for (const ch of value) {
    counts.set(ch, (counts.get(ch) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const p = count / value.length;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

function makePreview(token: string): string {
  return token.length > 8 ? `${token.slice(0, 4)}…${token.slice(-4)}` : "***";
}

function findTokenEnd(text: string, start: number): number {
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (
      ch === " " ||
      ch === "\n" ||
      ch === "\r" ||
      ch === "\t" ||
      ch === '"' ||
      ch === "'" ||
      ch === "," ||
      ch === ";" ||
      ch === ")" ||
      ch === "]" ||
      ch === "}"
    ) {
      return i;
    }
  }
  return text.length;
}

function mergeOverlappingFindings(findings: SecretFinding[]): SecretFinding[] {
  if (findings.length <= 1) return findings;
  const sorted = [...findings].sort(
    (a, b) => a.start - b.start || b.end - a.end,
  );
  const merged: SecretFinding[] = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (last && item.start <= last.end) {
      if (item.end > last.end) {
        last.end = item.end;
      }
      continue;
    }
    merged.push({ ...item });
  }
  return merged;
}

/** Scansione euristica client-side (allineata a `src-tauri/src/context/mod.rs`). */
export function scanSecretsLocal(text: string): SecretFinding[] {
  if (!text) return [];
  const findings: SecretFinding[] = [];

  for (const { rule, prefix } of SECRET_PATTERNS) {
    let from = 0;
    while (from < text.length) {
      const idx = text.indexOf(prefix, from);
      if (idx === -1) break;
      const end = findTokenEnd(text, idx);
      const token = text.slice(idx, end);
      if (!isPlaceholderSecret(token) && token.length >= 12) {
        findings.push({ rule, preview: makePreview(token), start: idx, end });
      }
      from = Math.max(end, idx + prefix.length);
    }
  }

  // PEM private key blocks (extends through matching -----END ...----- line, or blank line/EOF if truncated)
  let pemFrom = 0;
  while (pemFrom < text.length) {
    const start = text.indexOf("-----BEGIN ", pemFrom);
    if (start === -1) break;
    const endMarker = text.indexOf("-----END ", start);
    let end: number;
    if (endMarker !== -1) {
      const closingDashes = text.indexOf("-----", endMarker + 9);
      end = closingDashes !== -1 ? closingDashes + 5 : text.indexOf("\n", endMarker);
      if (end === -1) end = text.length;
    } else {
      const blankIdx = text.search(/\r?\n[ \t]*\r?\n/);
      const relBlank = text.slice(start).search(/\r?\n[ \t]*\r?\n/);
      if (relBlank !== -1) {
        end = start + relBlank;
      } else {
        end = blankIdx > start ? blankIdx : text.length;
      }
    }
    const token = text.slice(start, end);
    findings.push({
      rule: "Private key PEM",
      preview: makePreview(token),
      start,
      end,
    });
    pemFrom = Math.max(end, start + "-----BEGIN ".length);
  }

  // JWT tokens
  const jwtRegex = /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g;
  for (const match of text.matchAll(jwtRegex)) {
    const start = match.index ?? -1;
    if (start < 0) continue;
    const token = match[0];
    findings.push({
      rule: "JWT token",
      preview: makePreview(token),
      start,
      end: start + token.length,
    });
  }

  // Bearer <token>
  const bearerRegex = /(^|[^A-Za-z0-9_])bearer[ \t]+([^\s"',;)\]}]{16,})/gi;
  for (const match of text.matchAll(bearerRegex)) {
    const token = match[2];
    if (!token || isPlaceholderSecret(token)) continue;
    const matchStart = match.index ?? 0;
    const start = matchStart + match[0].length - token.length;
    findings.push({
      rule: "Bearer token",
      preview: makePreview(token),
      start,
      end: start + token.length,
    });
  }

  // Database URLs with embedded credentials (check placeholder on password segment only)
  const dbUrlRegex =
    /(?:postgres|postgresql|mysql|mariadb|mongodb|mongodb\+srv|redis|rediss|amqp|amqps):\/\/[^/\s:@]+:([^/\s@]+)@[^\s"',;)\]}]+/gi;
  for (const match of text.matchAll(dbUrlRegex)) {
    const start = match.index ?? -1;
    if (start < 0) continue;
    const token = match[0];
    const password = match[1] ?? "";
    if (isPlaceholderSecret(password)) continue;
    findings.push({
      rule: "Database URL credentials",
      preview: makePreview(token),
      start,
      end: start + token.length,
    });
  }

  // `.env` / key-value secret assignments (`KEY=VALUE` / `KEY: VALUE`)
  let lineOffset = 0;
  for (const line of text.split("\n")) {
    const cleanLine = line.endsWith("\r") ? line.slice(0, -1) : line;
    const trimmedStart = cleanLine.length - cleanLine.trimStart().length;
    const content = cleanLine.slice(trimmedStart);
    if (content && !content.startsWith("#")) {
      const eqIdx = content.indexOf("=");
      const colIdx = content.indexOf(":");
      const sepIdx =
        eqIdx !== -1 && colIdx !== -1
          ? Math.min(eqIdx, colIdx)
          : eqIdx !== -1
            ? eqIdx
            : colIdx;
      if (sepIdx !== -1) {
        const rawKey = content.slice(0, sepIdx).trim();
        const key = rawKey.startsWith("export ")
          ? rawKey.slice(7).trim()
          : rawKey;
        const upperKey = key.toUpperCase();
        const isSecretKey =
          /^[A-Z0-9_]{1,64}$/.test(upperKey) &&
          SECRET_ENV_KEY_MARKERS.some((marker) => upperKey.includes(marker));
        if (isSecretKey) {
          const afterSep = content.slice(sepIdx + 1);
          const leadingWs = afterSep.length - afterSep.trimStart().length;
          const valRaw = afterSep.slice(leadingWs).trimEnd();
          let valStart: number;
          let valEnd: number;
          let value: string;
          if (valRaw.startsWith('"') || valRaw.startsWith("'")) {
            const quote = valRaw[0];
            const closingIdx = valRaw.indexOf(quote, 1);
            if (closingIdx > 1) {
              const trailing = valRaw.slice(closingIdx + 1).trimStart();
              if (trailing === "" || trailing.startsWith("#")) {
                valStart = lineOffset + trimmedStart + sepIdx + 1 + leadingWs + 1;
                valEnd = valStart + closingIdx - 1;
                value = valRaw.slice(1, closingIdx);
              } else {
                valStart = lineOffset + trimmedStart + sepIdx + 1 + leadingWs;
                valEnd = findTokenEnd(text, valStart);
                value = text.slice(valStart, valEnd);
              }
            } else {
              valStart = lineOffset + trimmedStart + sepIdx + 1 + leadingWs;
              valEnd = findTokenEnd(text, valStart);
              value = text.slice(valStart, valEnd);
            }
          } else {
            valStart = lineOffset + trimmedStart + sepIdx + 1 + leadingWs;
            valEnd = findTokenEnd(text, valStart);
            value = text.slice(valStart, valEnd);
          }
          if (
            value.length >= 12 &&
            !isPlaceholderSecret(value) &&
            (shannonEntropy(value) >= 3.0 || value.length >= 20)
          ) {
            findings.push({
              rule: ".env secret value",
              preview: makePreview(value),
              start: valStart,
              end: valEnd,
            });
          }
        }
      }
    }
    lineOffset += line.length + 1;
  }

  return mergeOverlappingFindings(findings);
}

/** Sostituisce tutti i token rilevati con `[REDACTED]`. */
export function redactSecrets(text: string, findings: SecretFinding[]): string {
  if (findings.length === 0) return text;
  const merged = mergeOverlappingFindings(findings).sort(
    (a, b) => b.start - a.start,
  );
  let out = text;
  for (const f of merged) {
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
