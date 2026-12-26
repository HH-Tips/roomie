export type ProviderProtocol = "openai-compatible" | "anthropic-compatible";

export interface CustomModelConfig {
  id: string;
  label: string;
  contextLimit?: number;
  supportsImages: boolean;
  pinned: boolean;
  enabled: boolean;
}

/** Metadati persistibili del provider remoto (zero API key in chiaro). */
export interface CustomProviderConfig {
  id: string;
  displayName: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  models: CustomModelConfig[];
  secretRef: string;
  /** Flag di sola lettura: indica se il keyring OS contiene la chiave. */
  hasSecret?: boolean;
}

export interface SaveProviderResponse {
  providers: CustomProviderConfig[];
  importedCount: number;
  fetchWarning?: string | null;
}

export interface LocalDiscoveryCandidate {
  id: string;
  label: string;
  protocol: ProviderProtocol;
  baseUrl: string;
  reachable: boolean;
  detectedModels: string[];
}

export interface BootstrapCheckResult {
  ok: boolean;
  injectedProviderIds: string[];
  missingProviderIds: string[];
  warning?: string;
  fallbackAvailable: boolean;
}

export interface OpencodeFallbackStatus {
  active: boolean;
  configPath: string;
  managedProviderIds: string[];
}

export interface AgenticSmokeTestResult {
  ok: boolean;
  providerId: string;
  modelId: string;
  supportsToolCalling: boolean;
  latencyMs: number;
  toolNameCalled?: string | null;
  summary: string;
}

export interface PinnedFavorite {
  id: string;
  label: string;
  harnessId: string;
  modelId: string;
  mode?: string;
  reasoning?: string;
}
