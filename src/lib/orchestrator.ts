import type {
  AgentCapabilities,
  ConfigOption,
  HarnessDescriptor,
  OrchestratorConfig,
  OrchestratorMode,
} from "@/types";
import { ORCHESTRATOR_HARNESS_ID } from "@/types";

export const ORCHESTRATOR_MODE_OPTION_ID = "mode";

const EMPTY_CAPABILITIES: AgentCapabilities = {
  protocolVersion: 1,
  supportsImages: false,
  supportsMcpHttp: false,
  session: {
    loadSession: false,
    resume: false,
    list: false,
    close: false,
    delete: false,
    title: false,
    fork: false,
  },
  authMethods: [],
};

export function isReasoningOption(opt: ConfigOption): boolean {
  return (
    opt.category === "thought_level" ||
    opt.id.includes("thought") ||
    opt.id.includes("reason")
  );
}

export function buildOrchestratorModeOptions(
  mode: OrchestratorMode,
  labels: { modeLabel: string; planLabel: string; buildLabel: string },
): ConfigOption[] {
  return [
    {
      id: ORCHESTRATOR_MODE_OPTION_ID,
      label: labels.modeLabel,
      category: "mode",
      currentValue: mode,
      options: [
        { value: "plan", label: labels.planLabel },
        { value: "build", label: labels.buildLabel },
      ],
    },
  ];
}

export function buildOrchestratorDescriptor(
  config: OrchestratorConfig,
  realHarnesses: HarnessDescriptor[],
  displayName: string,
): HarnessDescriptor {
  const orchH = realHarnesses.find((h) => h.id === config.orchestrator.harnessId);
  const execH = realHarnesses.find((h) => h.id === config.executor.harnessId);
  const configured = Boolean(orchH && execH);
  const bothAvailable = Boolean(orchH?.available && execH?.available);
  const state = !configured
    ? "stopped"
    : orchH?.state === "connected" && execH?.state === "connected"
      ? "connected"
      : orchH?.state === "error" || execH?.state === "error"
        ? "error"
        : orchH?.state === "auth_required" || execH?.state === "auth_required"
          ? "auth_required"
          : "stopped";

  return {
    id: ORCHESTRATOR_HARNESS_ID,
    displayName,
    priority: 99,
    command: "",
    args: [],
    supportsCustomModels: false,
    state,
    available: bothAvailable || configured,
    capabilities: {
      ...EMPTY_CAPABILITIES,
      supportsImages: Boolean(orchH?.capabilities.supportsImages),
    },
  };
}

export function isOrchestratorConfigured(config: OrchestratorConfig): boolean {
  return Boolean(
    config.orchestrator.harnessId.trim() && config.executor.harnessId.trim(),
  );
}

export function formatShortModel(modelId: string | undefined, fallback: string): string {
  const raw = modelId?.trim() || "";
  if (!raw) return fallback;
  const slash = raw.lastIndexOf("/");
  return slash !== -1 && slash < raw.length - 1 ? raw.slice(slash + 1) : raw;
}

export function formatOrchestratorPairLabel(config: OrchestratorConfig): string {
  const orch = formatShortModel(
    config.orchestrator.modelId,
    config.orchestrator.harnessId || "?",
  );
  const exec = formatShortModel(
    config.executor.modelId,
    config.executor.harnessId || "?",
  );
  return `${orch} → ${exec}`;
}
