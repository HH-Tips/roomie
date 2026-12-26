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

export interface SttConfig {
  backend: SttBackendKind;
  whisperBinary?: string;
  apiEndpoint?: string;
  model?: string;
  language?: string;
}

export interface TranscriptionResult {
  text: string;
  backend: SttBackendKind;
  durationMs: number;
}
