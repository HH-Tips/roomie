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
});
