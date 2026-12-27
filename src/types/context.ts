export interface PathMatch {
  relativePath: string;
  absolutePath: string;
  fileUri: string;
  isDir: boolean;
}

export interface RecentCwdEntry {
  path: string;
  lastUsedAt: number;
  pinned: boolean;
}

export interface GitCwdStatus {
  branch: string;
  dirty: boolean;
}

export interface SecretFinding {
  rule: string;
  preview: string;
  start: number;
  end: number;
}

export interface AttachedFileItem {
  id: string;
  name: string;
  kind: "file" | "file_ref" | "image";
  mimeType: string;
  sizeBytes?: number;
  dataUrl?: string;
  thumbnailDataUrl?: string;
  textContent?: string;
  uri?: string;
  relativePath?: string;
  absolutePath?: string;
}

export interface ImageFileData {
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export type SttBackendKind =
  | "local_whisper"
  | "openai_compatible_api"
  | "disabled";

export type WhisperComputeDevice = "cpu_ram" | "gpu_vram";

export type WhisperBinarySource = "path" | "managed" | "custom" | "missing";

export interface WhisperModelStatus {
  id: string;
  label: string;
  filename: string;
  sizeMb: number;
  memoryMb: number;
  multilingual: boolean;
  quantized: boolean;
  downloaded: boolean;
  localPath?: string | null;
  fileSizeBytes?: number | null;
}

export interface WhisperEnvironmentStatus {
  available: boolean;
  source: WhisperBinarySource;
  resolvedBinaryPath?: string | null;
  pathBinary?: string | null;
  managedBinary?: string | null;
  managedVersion?: string | null;
  managedVariant?: string | null;
  gpuSupportedHint?: boolean | null;
  canDownloadBinary: boolean;
  downloadGpuAvailable: boolean;
  cpuCount: number;
  recommendedThreads: number;
  modelsDir: string;
  models: WhisperModelStatus[];
}

export interface WhisperDownloadProgress {
  kind: "binary" | "model" | string;
  targetId: string;
  stage: "resolving" | "downloading" | "extracting" | "done" | "cancelled" | "error" | string;
  downloadedBytes: number;
  totalBytes?: number | null;
  percent?: number | null;
  message?: string | null;
}

export interface SttConfig {
  backend: SttBackendKind;
  whisperBinary?: string;
  apiEndpoint?: string;
  model?: string;
  language?: string;
  computeDevice?: WhisperComputeDevice;
  threads?: number;
}

export interface TranscriptionResult {
  text: string;
  backend: SttBackendKind;
  durationMs: number;
}
