import { describe, expect, it } from "vitest";
import {
  buildProviderEnvVarName,
  redactSecrets,
  scanSecretsLocal,
  validateProviderBaseUrl,
} from "@/lib/security";

describe("security helpers", () => {
  it("detects and redacts common secret tokens", () => {
    const input = "Authorization: Bearer sk-1234567890abcdef and ghp_abcdefghijkl";
    const findings = scanSecretsLocal(input);
    expect(findings.length).toBeGreaterThanOrEqual(2);
    const redacted = redactSecrets(input, findings);
    expect(redacted).not.toContain("sk-1234567890abcdef");
    expect(redacted).not.toContain("ghp_abcdefghijkl");
    expect(redacted).toContain("[REDACTED]");
  });

  it("detects .env assignments, Bearer tokens, DB URLs, JWTs, and PEM blocks", () => {
    const input = [
      "API_KEY=a9F3kLm2Np8Qr5Tv1Wx7",
      "SAFE_KEY={env:MY_REAL_KEY}",
      "EXAMPLE_TOKEN=your_example_token_value",
      "Authorization: Bearer abcdef1234567890XYZ",
      "DATABASE_URL=postgres://admin:S3cr3tP4ss!@db.internal:5432/app",
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c",
      "-----BEGIN PRIVATE KEY-----",
      "MIIEvQIBADANBgkqhkiG9w0B",
      "-----END PRIVATE KEY-----",
    ].join("\n");

    const findings = scanSecretsLocal(input);
    expect(findings.length).toBeGreaterThanOrEqual(5);
    const redacted = redactSecrets(input, findings);
    expect(redacted).toContain("API_KEY=[REDACTED]");
    expect(redacted).toContain("SAFE_KEY={env:MY_REAL_KEY}");
    expect(redacted).toContain("EXAMPLE_TOKEN=your_example_token_value");
    expect(redacted).not.toContain("abcdef1234567890XYZ");
    expect(redacted).not.toContain("S3cr3tP4ss!");
    expect(redacted).not.toContain("MIIEvQIBADANBgkqhkiG9w0B");
  });

  it("validates Anthropic and OpenAI-compatible base URLs", () => {
    expect(
      validateProviderBaseUrl("openai-compatible", "https://api.openai.com/v1"),
    ).toBeNull();
    expect(
      validateProviderBaseUrl("openai-compatible", "ftp://api.openai.com/v1"),
    ).not.toBeNull();
    expect(
      validateProviderBaseUrl("anthropic-compatible", "https://api.anthropic.com/v1"),
    ).toBeNull();
    expect(
      validateProviderBaseUrl("anthropic-compatible", "https://api.anthropic.com"),
    ).not.toBeNull();
    expect(
      validateProviderBaseUrl(
        "anthropic-compatible",
        "https://api.anthropic.com/v1/messages",
      ),
    ).not.toBeNull();
  });

  it("builds sanitized environment variable names", () => {
    expect(buildProviderEnvVarName("my-provider.01")).toBe(
      "ROOMIE_PROVIDER_KEY_MY_PROVIDER_01",
    );
  });

  it("handles truncated PEM, quoted .env comments, DB URL password-only check, and UTF-16 offsets", () => {
    const truncatedPem =
      "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234567890abcdef\n\nnext paragraph";
    const pemRedacted = redactSecrets(truncatedPem, scanSecretsLocal(truncatedPem));
    expect(pemRedacted).toBe("[REDACTED]\n\nnext paragraph");

    const envWithComment =
      'API_KEY="a9F3kLm2Np8Qr5Tv1Wx7" # production key\n';
    const envRedacted = redactSecrets(envWithComment, scanSecretsLocal(envWithComment));
    expect(envRedacted).toContain('API_KEY="[REDACTED]" # production key');
    expect(envRedacted).not.toContain("a9F3kLm2Np8Qr5Tv1Wx7");

    const dbPlaceholderHost =
      "postgres://example:R3alS3cr3tP4ss!@db.example.com:5432/app";
    const dbFindings = scanSecretsLocal(dbPlaceholderHost);
    expect(dbFindings.length).toBeGreaterThanOrEqual(1);
    expect(redactSecrets(dbPlaceholderHost, dbFindings)).not.toContain("R3alS3cr3tP4ss!");

    const dbPlaceholderPwd =
      "postgres://admin:your_example_password@db.internal:5432/app";
    expect(scanSecretsLocal(dbPlaceholderPwd)).toHaveLength(0);

    const unicode = "Ecco perché 🚀 è importante: sk-1234567890abcdef grazie!";
    const uFindings = scanSecretsLocal(unicode);
    expect(uFindings.length).toBe(1);
    expect(redactSecrets(unicode, uFindings)).toBe(
      "Ecco perché 🚀 è importante: [REDACTED] grazie!",
    );
  });
});
