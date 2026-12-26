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

/** Set di occhi per le diverse espressioni e stati della mascotte. */
export interface MascotEyes {
  idle?: PixelRect[];
  blink?: PixelRect[];
  happy?: PixelRect[];
  poke?: PixelRect[];
  sad?: PixelRect[];
  cry?: PixelRect[];
  confused?: PixelRect[];
  love?: PixelRect[];
  error?: PixelRect[];
}

export type MascotSource = "builtin" | "custom";
export type MascotKind = "2d" | "3d";

/** Definizione completa di una mascotte (`3d` integrata oppure `2d` pixel-art). */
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

