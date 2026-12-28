import { describe, expect, it } from "vitest";
import { sanitizeHistoryForPersistence, sanitizeTempHistoryForPersistence } from "@/lib/history";
import {
  buildOrchestratorDescriptor,
  buildOrchestratorModeOptions,
  formatOrchestratorPairLabel,
  formatShortModel,
  isOrchestratorConfigured,
  isReasoningOption,
} from "@/lib/orchestrator";
import type { HarnessDescriptor, HistoryItem, OrchestratorConfig } from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

const BASE_HARNESS: HarnessDescriptor = {
  id: "opencode",
  displayName: "OpenCode",
  priority: 1,
  command: "opencode",
  args: ["acp"],
  supportsCustomModels: true,
  state: "connected",
  available: true,
  capabilities: {
    protocolVersion: 1,
    supportsImages: true,
    supportsMcpHttp: true,
    session: {
      loadSession: true,
      resume: true,
      list: true,
      close: true,
      delete: false,
      title: false,
      fork: true,
    },
    authMethods: [],
  },
};

const SAMPLE_CONFIG: OrchestratorConfig = {
  enabled: true,
  orchestrator: {
    harnessId: "opencode",
    modelId: "anthropic/claude-opus-4-6",
    reasoning: "high",
  },
  executor: {
    harnessId: "agy",
    modelId: "gemini-2.5-pro",
    reasoning: "medium",
  },
  defaultMode: "plan",
  maxIterations: 5,
};

describe("orchestrator helpers", () => {
  it("builds Plan/Build synthetic config options", () => {
    const opts = buildOrchestratorModeOptions("build", {
      modeLabel: "Mode",
      planLabel: "Plan",
      buildLabel: "Build",
    });
    expect(opts).toHaveLength(1);
    expect(opts[0].id).toBe("mode");
    expect(opts[0].currentValue).toBe("build");
    expect(opts[0].options.map((o) => o.value)).toEqual(["plan", "build"]);
  });

  it("detects reasoning options", () => {
    expect(
      isReasoningOption({
        id: "thought_level",
        label: "Reasoning",
        category: "thought_level",
        currentValue: "high",
        options: [],
      }),
    ).toBe(true);
    expect(
      isReasoningOption({
        id: "model",
        label: "Model",
        category: "model",
        currentValue: "x",
        options: [],
      }),
    ).toBe(false);
  });

  it("formats short model names and orchestrator pair labels", () => {
    expect(formatShortModel("anthropic/claude-opus-4-6", "opencode")).toBe(
      "claude-opus-4-6",
    );
    expect(formatShortModel("", "opencode")).toBe("opencode");
    expect(formatOrchestratorPairLabel(SAMPLE_CONFIG)).toBe(
      "claude-opus-4-6 → gemini-2.5-pro",
    );
  });

  it("checks configuration completeness and builds synthetic descriptor", () => {
    expect(isOrchestratorConfigured(SAMPLE_CONFIG)).toBe(true);
    expect(
      isOrchestratorConfigured({
        ...SAMPLE_CONFIG,
        executor: { harnessId: "", modelId: "", reasoning: null },
      }),
    ).toBe(false);

    const desc = buildOrchestratorDescriptor(
      SAMPLE_CONFIG,
      [
        BASE_HARNESS,
        { ...BASE_HARNESS, id: "agy", displayName: "Antigravity CLI", state: "connected" },
      ],
      "Orchestrator",
    );
    expect(desc.id).toBe(ORCHESTRATOR_HARNESS_ID);
    expect(desc.state).toBe("connected");
    expect(desc.available).toBe(true);
    expect(desc.capabilities.session.fork).toBe(false);
  });

  it("sanitizes stale pending plan proposals to rejected on persistence", () => {
    const thread: HistoryItem = {
      id: "t1",
      group: "Oggi",
      title: "Orch",
      meta: "meta",
      harnessId: ORCHESTRATOR_HARNESS_ID,
      modelId: "a → b",
      cwd: "/tmp",
      orchestratorMode: "plan",
      orchestratorSessions: {
        orchestratorHarnessId: "opencode",
        orchestratorSessionId: "s-1",
      },
      messages: [
        {
          id: "m1",
          role: "assistant",
          content: "Plan ready",
          timestamp: "12:00",
          streaming: true,
          agentRole: "orchestrator",
          agentPhase: "planning",
          planProposal: {
            planId: "plan-1",
            summary: "Test",
            plan: "1. Edit",
            iteration: 1,
            orchestratorHarnessId: "opencode",
            orchestratorModelId: "m1",
            executorHarnessId: "agy",
            executorModelId: "m2",
            status: "pending",
          },
        },
      ],
    };

    const persisted = sanitizeHistoryForPersistence([thread]);
    expect(persisted[0].messages[0].planProposal?.status).toBe("rejected");
    expect(persisted[0].orchestratorSessions?.orchestratorSessionId).toBe("s-1");

    const tempPersisted = sanitizeTempHistoryForPersistence([
      { ...thread, temporary: true },
    ]);
    expect(tempPersisted[0].messages[0].planProposal?.status).toBe("rejected");
  });
});
