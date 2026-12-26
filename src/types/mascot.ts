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

/** Sottoinsieme minimo obbligatorio di clip GLB embedded per bundle 3D custom. */
export const CORE_3D_CLIP_KEYS: readonly MascotAnimationKey[] = [
  "idle",
  "happy",
  "sad",
  "cry",
  "surprised",
  "confused",
  "love",
];

/** Preset di movimento sicuri per animazioni 2D e fallback procedurale 3D. */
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

/** Configurazione camera per inquadratura `portrait` o `full` di una mascotte 3D. */
export interface Mascot3DCamera {
  y: number;
  targetY: number;
  distance: number;
  fov: number;
}

/** Metadati del modello `.glb` e rig di una mascotte 3D. */
export interface Mascot3DConfig {
  modelFile: string;
  scale: number;
  yOffset: number;
  portraitCamera?: Mascot3DCamera;
  fullCamera?: Mascot3DCamera;
  headBone?: string;
  rootBone?: string;
  embeddedClips?: string[];
  glbHash?: string;
}

/** Configurazione di animazione per un'emozione/stato di una mascotte 3D. */
export interface Mascot3DAnimation {
  clip?: string | null;
  loop: boolean;
  speed: number;
  crossfadeSec: number;
  fallbackMotion: MascotMotionPreset;
  accentColor?: string | null;
}

export type MascotSource = "builtin" | "custom";
export type MascotKind = "2d" | "3d";

/** Definizione completa di un bundle mascotte (`3d` con `.glb` oppure `2d` pixel-art). */
export interface MascotDefinition {
  id: string;
  name: string;
  description: string;
  source: MascotSource;
  kind?: MascotKind;
  gridSize: number;
  body: PixelRect[];
  front: PixelRect[];
  eyes: MascotEyes;
  animations?: Partial<Record<MascotAnimationKey, Mascot2DAnimation>>;
  model3d?: Mascot3DConfig;
  animations3d?: Partial<Record<MascotAnimationKey, Mascot3DAnimation>>;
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
