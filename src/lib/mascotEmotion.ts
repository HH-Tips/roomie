export type BitMascotEmotion =
  | "happy"
  | "sad"
  | "cry"
  | "surprised"
  | "confused"
  | "love";

export const BIT_MASCOT_EMOTIONS: readonly BitMascotEmotion[] = [
  "happy",
  "sad",
  "cry",
  "surprised",
  "confused",
  "love",
];

const EMOTION_ALT = BIT_MASCOT_EMOTIONS.join("|");

/**
 * Matcha `:emotion:` solo quando è separato da confini sicuri
 * (inizio/fine testo, whitespace o punteggiatura esterna) per evitare
 * falsi positivi dentro URL, identificatori o stringhe tipo `foo:happy:bar`.
 */
const EMOTION_TOKEN_RE = new RegExp(
  `(^|[\\s([{"']):(${EMOTION_ALT}):(?=$|[\\s.,!?;:)\\]}"'])`,
  "gi",
);

/**
 * Segmenta il testo separando i blocchi di codice fenced (```...```)
 * e il codice inline (`...`) dal testo normale.
 */
function splitByCodeSegments(
  input: string,
): Array<{ isCode: boolean; text: string }> {
  const result: Array<{ isCode: boolean; text: string }> = [];
  const codeRe = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = codeRe.exec(input)) !== null) {
    if (match.index > lastIndex) {
      result.push({ isCode: false, text: input.slice(lastIndex, match.index) });
    }
    result.push({ isCode: true, text: match[0] });
    lastIndex = codeRe.lastIndex;
  }

  if (lastIndex < input.length) {
    result.push({ isCode: false, text: input.slice(lastIndex) });
  }

  return result;
}

/**
 * Estrae l'ultima emozione valida `:emotion:` dal testo della risposta,
 * ignorando blocchi di codice e inline code.
 */
export function extractLastMascotEmotion(
  text: string,
): BitMascotEmotion | null {
  if (!text) return null;

  let lastEmotion: BitMascotEmotion | null = null;
  for (const segment of splitByCodeSegments(text)) {
    if (segment.isCode) continue;
    EMOTION_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = EMOTION_TOKEN_RE.exec(segment.text)) !== null) {
      lastEmotion = match[2].toLowerCase() as BitMascotEmotion;
    }
  }

  return lastEmotion;
}

/**
 * Rimuove i token `:emotion:` validi fuori dai blocchi di codice
 * così la chat resta pulita mantenendo il testo originale intatto.
 */
export function stripMascotEmotionTokens(markdown: string): string {
  if (!markdown || !markdown.includes(":")) return markdown;

  return splitByCodeSegments(markdown)
    .map((segment) => {
      if (segment.isCode) return segment.text;
      EMOTION_TOKEN_RE.lastIndex = 0;
      let out = "";
      let lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = EMOTION_TOKEN_RE.exec(segment.text)) !== null) {
        const prefix = match[1];
        const matchStart = match.index;
        const matchEnd = matchStart + match[0].length;
        const beforeToken = segment.text.slice(lastIndex, matchStart);
        const afterChar = segment.text[matchEnd] ?? "";

        // Keep prefix unless removing the token leaves double spaces or a space before punctuation.
        if (prefix === " " && (afterChar === " " || /[.,!?;:)\]}"']/.test(afterChar))) {
          out += beforeToken;
        } else if (prefix === "" && afterChar === " " && (out.length === 0 || out.endsWith("\n"))) {
          out += beforeToken;
          lastIndex = matchEnd + 1;
          continue;
        } else {
          out += beforeToken + prefix;
        }
        lastIndex = matchEnd;
      }
      out += segment.text.slice(lastIndex);
      return out;
    })
    .join("");
}
