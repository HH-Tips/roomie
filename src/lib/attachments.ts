import type {
  ChatMessage,
  CustomProviderConfig,
  HarnessDescriptor,
  MessageAttachment,
} from "@/types";

export const MAX_THUMBNAIL_EDGE_PX = 800;
export const SMALL_DATA_URL_PASSTHROUGH_CHARS = 80_000;
export const MAX_PERSISTED_PREVIEW_CHARS = 250_000;

export type AttachmentCategory =
  | "image"
  | "pdf"
  | "code"
  | "shell"
  | "json"
  | "config"
  | "spreadsheet"
  | "document"
  | "archive"
  | "audio"
  | "video"
  | "generic";

const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "webp",
  "gif",
  "bmp",
  "svg",
  "avif",
  "ico",
  "heic",
  "heif",
  "tif",
  "tiff",
]);

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "rs",
  "py",
  "go",
  "java",
  "kt",
  "kts",
  "swift",
  "c",
  "cc",
  "cpp",
  "cxx",
  "h",
  "hpp",
  "cs",
  "php",
  "rb",
  "lua",
  "zig",
  "dart",
  "scala",
  "clj",
  "ex",
  "exs",
  "erl",
  "hs",
  "ml",
  "r",
  "sql",
  "graphql",
  "gql",
  "proto",
  "html",
  "htm",
  "css",
  "scss",
  "sass",
  "less",
  "vue",
  "svelte",
  "astro",
]);

const SHELL_EXTENSIONS = new Set([
  "sh",
  "bash",
  "zsh",
  "fish",
  "ps1",
  "psm1",
  "bat",
  "cmd",
  "nu",
]);

const JSON_EXTENSIONS = new Set(["json", "jsonc", "json5", "jsonl", "ndjson"]);

const CONFIG_EXTENSIONS = new Set([
  "toml",
  "yaml",
  "yml",
  "ini",
  "cfg",
  "conf",
  "env",
  "properties",
  "xml",
  "lock",
]);

const SPREADSHEET_EXTENSIONS = new Set(["csv", "tsv", "xlsx", "xls", "ods", "parquet"]);

const DOCUMENT_EXTENSIONS = new Set([
  "md",
  "mdx",
  "txt",
  "rtf",
  "doc",
  "docx",
  "odt",
  "log",
  "rst",
  "tex",
]);

const ARCHIVE_EXTENSIONS = new Set([
  "zip",
  "tar",
  "gz",
  "tgz",
  "bz2",
  "xz",
  "zst",
  "7z",
  "rar",
]);

const AUDIO_EXTENSIONS = new Set([
  "mp3",
  "wav",
  "ogg",
  "opus",
  "flac",
  "m4a",
  "aac",
  "webm",
]);

const VIDEO_EXTENSIONS = new Set(["mp4", "mkv", "mov", "avi", "m4v", "ogv"]);

const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  heic: "image/heic",
  heif: "image/heif",
  tif: "image/tiff",
  tiff: "image/tiff",
  pdf: "application/pdf",
  json: "application/json",
  jsonc: "application/json",
  jsonl: "application/x-ndjson",
  md: "text/markdown",
  mdx: "text/markdown",
  txt: "text/plain",
  log: "text/plain",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  html: "text/html",
  htm: "text/html",
  css: "text/css",
  xml: "application/xml",
  yaml: "application/yaml",
  yml: "application/yaml",
  toml: "application/toml",
  js: "text/javascript",
  mjs: "text/javascript",
  cjs: "text/javascript",
  ts: "text/typescript",
  tsx: "text/typescript",
  jsx: "text/javascript",
  rs: "text/x-rust",
  py: "text/x-python",
  go: "text/x-go",
  sh: "text/x-shellscript",
  bash: "text/x-shellscript",
  zip: "application/zip",
  gz: "application/gzip",
  tar: "application/x-tar",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  flac: "audio/flac",
  m4a: "audio/mp4",
  mp4: "video/mp4",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
};

const LEGACY_ATTACHMENTS_SUFFIX_RE = /\n?\[(?:Allegati|Attachments):\s*([^\]]+)\]\s*$/;

export function getFileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx + 1).toLowerCase();
}

export function isImageFileName(name: string): boolean {
  return IMAGE_EXTENSIONS.has(getFileExtension(name));
}

export function inferMimeTypeFromName(name: string): string {
  const ext = getFileExtension(name);
  return Object.hasOwn(MIME_BY_EXT, ext)
    ? MIME_BY_EXT[ext]
    : "application/octet-stream";
}

export function classifyAttachment(att: {
  name: string;
  kind?: string;
  mimeType?: string;
}): { category: AttachmentCategory; extLabel: string } {
  const ext = getFileExtension(att.name);
  const mime = (att.mimeType ?? "").toLowerCase();

  let category: AttachmentCategory = "generic";
  if (att.kind === "image" || mime.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) {
    category = "image";
  } else if (ext === "pdf" || mime === "application/pdf") {
    category = "pdf";
  } else if (JSON_EXTENSIONS.has(ext) || mime.includes("json")) {
    category = "json";
  } else if (SHELL_EXTENSIONS.has(ext) || mime.includes("shellscript")) {
    category = "shell";
  } else if (CODE_EXTENSIONS.has(ext)) {
    category = "code";
  } else if (CONFIG_EXTENSIONS.has(ext) || mime.includes("yaml") || mime.includes("toml")) {
    category = "config";
  } else if (SPREADSHEET_EXTENSIONS.has(ext) || mime.includes("csv") || mime.includes("spreadsheet")) {
    category = "spreadsheet";
  } else if (ARCHIVE_EXTENSIONS.has(ext) || mime.includes("zip") || mime.includes("tar") || mime.includes("gzip")) {
    category = "archive";
  } else if (VIDEO_EXTENSIONS.has(ext) || mime.startsWith("video/")) {
    category = "video";
  } else if (AUDIO_EXTENSIONS.has(ext) || mime.startsWith("audio/")) {
    category = "audio";
  } else if (DOCUMENT_EXTENSIONS.has(ext) || mime.startsWith("text/")) {
    category = "document";
  }

  const rawLabel = ext ? ext.toUpperCase() : category === "image" ? "IMG" : "FILE";
  const extLabel = rawLabel.length > 6 ? rawLabel.slice(0, 6) : rawLabel;
  return { category, extLabel };
}

export function formatAttachmentSize(bytes?: number): string | null {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(kb >= 10 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(mb >= 10 ? 0 : 1)} MB`;
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function encodeCanvasThumbnail(
  img: HTMLImageElement,
  maxEdge: number,
  quality: number,
): string | undefined {
  const naturalW = img.naturalWidth || img.width;
  const naturalH = img.naturalHeight || img.height;
  if (!naturalW || !naturalH) return undefined;

  const scale = Math.min(1, maxEdge / Math.max(naturalW, naturalH));
  const width = Math.max(1, Math.round(naturalW * scale));
  const height = Math.max(1, Math.round(naturalH * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;

  ctx.drawImage(img, 0, 0, width, height);
  const webp = canvas.toDataURL("image/webp", quality);
  if (webp.startsWith("data:image/webp")) {
    return webp;
  }
  return canvas.toDataURL("image/jpeg", Math.min(0.85, quality + 0.04));
}

export async function createImageThumbnailDataUrl(
  dataUrl: string,
  maxEdge = MAX_THUMBNAIL_EDGE_PX,
): Promise<string | undefined> {
  if (!dataUrl || !dataUrl.startsWith("data:image/")) return undefined;

  if (
    dataUrl.length <= SMALL_DATA_URL_PASSTHROUGH_CHARS ||
    dataUrl.startsWith("data:image/svg+xml") ||
    dataUrl.startsWith("data:image/gif")
  ) {
    return dataUrl.length <= MAX_PERSISTED_PREVIEW_CHARS ? dataUrl : undefined;
  }

  try {
    const img = await loadImageElement(dataUrl);
    const primary = encodeCanvasThumbnail(img, maxEdge, 0.78);
    if (primary && primary.length <= MAX_PERSISTED_PREVIEW_CHARS) {
      return primary;
    }
    const compact = encodeCanvasThumbnail(img, 480, 0.72);
    if (compact && compact.length <= MAX_PERSISTED_PREVIEW_CHARS) {
      return compact;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function normalizeAttachmentEntry(
  entry: MessageAttachment | string,
  index: number,
  messageId: string,
): MessageAttachment {
  if (typeof entry !== "string") {
    return entry;
  }
  const name = entry.trim();
  return {
    id: `${messageId}-att-${index}`,
    name,
    kind: isImageFileName(name) ? "image" : "file",
    mimeType: inferMimeTypeFromName(name),
  };
}

export function resolveMessageDisplay(message: ChatMessage): {
  text: string;
  attachments: MessageAttachment[];
} {
  if (message.attachments && message.attachments.length > 0) {
    return {
      text: message.content,
      attachments: message.attachments.map((entry, idx) =>
        normalizeAttachmentEntry(entry, idx, message.id),
      ),
    };
  }

  if (message.role === "user" && message.content) {
    const match = LEGACY_ATTACHMENTS_SUFFIX_RE.exec(message.content);
    if (match) {
      const names = match[1]
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);
      if (names.length > 0) {
        const stripped = message.content.slice(0, match.index).trimEnd();
        const attachments: MessageAttachment[] = names.map((name, idx) => ({
          id: `${message.id}-legacy-att-${idx}`,
          name,
          kind: isImageFileName(name) ? "image" : "file",
          mimeType: inferMimeTypeFromName(name),
        }));
        return { text: stripped, attachments };
      }
    }
  }

  return { text: message.content, attachments: [] };
}

export function getAttachmentFallbackSummary(
  attachments: MessageAttachment[],
  label: string,
): string {
  if (attachments.length === 0) return "";
  return `[${label}: ${attachments.map((a) => a.name).join(", ")}]`;
}

const DEFAULT_MONO_FALLBACK =
  "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace";

export function buildMonoFontStack(fontName?: string): string {
  const cleaned = (fontName ?? "")
    .replace(/[\u0000-\u001f\u007f;{}'"\\]/g, "")
    .trim()
    .slice(0, 80);
  const family = cleaned || "JetBrains Mono";
  return `"${family}", ${DEFAULT_MONO_FALLBACK}`;
}

export function checkModelSupportsImages(
  harness: HarnessDescriptor | undefined,
  selectedModelId: string | undefined,
  providers: CustomProviderConfig[],
): boolean {
  if (harness && !harness.capabilities.supportsImages) {
    return false;
  }
  if (harness?.id === "opencode" && selectedModelId) {
    const slashIdx = selectedModelId.indexOf("/");
    if (slashIdx > 0) {
      const providerId = selectedModelId.slice(0, slashIdx);
      const modelId = selectedModelId.slice(slashIdx + 1);
      const provider = providers.find((p) => p.id === providerId);
      const model = provider?.models.find((m) => m.id === modelId);
      if (model) {
        return model.supportsImages !== false;
      }
    } else {
      for (const provider of providers) {
        const model = provider.models.find((m) => m.id === selectedModelId);
        if (model) {
          return model.supportsImages !== false;
        }
      }
    }
  }
  return true;
}
