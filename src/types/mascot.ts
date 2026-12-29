/** Le 15 chiavi canoniche di emozioni e stati supportate da ogni bundle mascotte. */
export const MASCOT_ANIMATION_KEYS = [
  "idle",
  "blink",
  "happy",
  "sad",
  "cry",
  "surprised",
  "confused",
  "love",
  "thinking",
  "tool_call",
  "listening",
  "permission",
  "full_auto",
  "done",
  "error",
] as const;

export type MascotAnimationKey = (typeof MASCOT_ANIMATION_KEYS)[number];

/** Preset di movimento sicuri per animazioni 2D. */
export const MASCOT_MOTION_PRESETS = [
  "none",
  "breathe",
  "hop",
  "wobble",
  "shake",
  "float",
  "pulse",
  "droop",
  "tilt",
  "nod",
  "pop",
  "vibrate",
] as const;

export type MascotMotionPreset = (typeof MASCOT_MOTION_PRESETS)[number];

/** Singolo rettangolo pixel-art reso in SVG come `<rect>`. */
export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Colore hex (`#RGB`, `#RRGGBB`, `#RRGGBBAA`) oppure token dinamico `$accent` / `$accentDark`. */
  fill: string;
  opacity?: number;
}

/** Set di occhi per le diverse espressioni e stati della mascotte 2D. */
export interface MascotEyes {
  idle?: PixelRect[];
  blink?: PixelRect[];
  happy?: PixelRect[];
  poke?: PixelRect[];
  surprised?: PixelRect[];
  sad?: PixelRect[];
  cry?: PixelRect[];
  confused?: PixelRect[];
  love?: PixelRect[];
  thinking?: PixelRect[];
  toolCall?: PixelRect[];
  listening?: PixelRect[];
  permission?: PixelRect[];
  fullAuto?: PixelRect[];
  done?: PixelRect[];
  error?: PixelRect[];
}

/** Animazione dichiarativa per un'emozione/stato di una mascotte 2D pixel-art. */
export interface Mascot2DAnimation {
  motion: MascotMotionPreset;
  durationMs: number;
  intensity: number;
  loop: boolean;
  frames?: PixelRect[][];
  frameDurationMs?: number;
  replaceEyes?: boolean;
}

export type MascotSource = "builtin" | "custom";

/** Definizione completa di un bundle mascotte 2D pixel-art. */
export interface MascotDefinition {
  id: string;
  name: string;
  description: string;
  source: MascotSource;
  kind?: "2d";
  gridSize: number;
  body: PixelRect[];
  front: PixelRect[];
  eyes: MascotEyes;
  animations?: Partial<Record<MascotAnimationKey, Mascot2DAnimation>>;
  useDefaultOverlays: boolean;
}

/** Snapshot completo esposto al frontend per la tab Impostazioni `Mascotte`. */
export interface MascotsOverview {
  mascotsDir: string;
  activeId: string;
  mascots: MascotDefinition[];
}

/** Richiesta di conferma eliminazione mascotte proveniente da un agente via MCP. */
export interface MascotDeleteRequest {
  requestId: string;
  id: string;
  name: string;
  description: string;
  active: boolean;
}

/** Richiesta di conferma eliminazione server MCP proveniente da un agente via MCP. */
export interface McpDeleteRequest {
  requestId: string;
  id: string;
  transport: string;
  enabled: boolean;
  detail: string;
}

/** Richiesta di conferma salvataggio/aggiornamento server MCP proveniente da un agente via MCP. */
export interface McpSaveRequest {
  requestId: string;
  id: string;
  transport: string;
  enabled: boolean;
  isUpdate: boolean;
  command?: string | null;
  args: string[];
  env: Record<string, string>;
  url?: string | null;
  headers: Record<string, string>;
}
