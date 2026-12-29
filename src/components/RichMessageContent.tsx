import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from "react";
import ReactMarkdown, {
  defaultUrlTransform,
  type Components,
  type ExtraProps,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import {
  AlertTriangle,
  Check,
  Copy,
  Info,
  Lightbulb,
  MessageSquareWarning,
  OctagonAlert,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { ipc } from "@/lib/ipc";
import { stripMascotEmotionTokens } from "@/lib/mascotEmotion";

interface RichMessageContentProps {
  content: string;
  isStreaming?: boolean;
  cwd?: string;
}

const MessageLinkCwdContext = createContext<string | undefined>(undefined);

/**
 * Colori semantici supportati per il testo colorato inline nella chat.
 * Ogni nome corrisponde a una regola CSS tarata sia per il tema chiaro che scuro.
 */
const SEMANTIC_COLORS = new Set([
  "blue",
  "green",
  "amber",
  "red",
  "purple",
  "cyan",
  "pink",
  "muted",
]);

/** Alias CSS comuni mappati ai colori semantici del tema per mantenere buon contrasto. */
const COLOR_ALIASES: Record<string, string> = {
  navy: "blue",
  royalblue: "blue",
  dodgerblue: "blue",
  skyblue: "cyan",
  sky: "cyan",
  aqua: "cyan",
  teal: "cyan",
  turquoise: "cyan",
  lime: "green",
  emerald: "green",
  forestgreen: "green",
  seagreen: "green",
  yellow: "amber",
  orange: "amber",
  gold: "amber",
  coral: "red",
  crimson: "red",
  darkred: "red",
  rose: "pink",
  magenta: "pink",
  fuchsia: "pink",
  violet: "purple",
  indigo: "purple",
  lavender: "purple",
  gray: "muted",
  grey: "muted",
  silver: "muted",
  slate: "muted",
};

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

function normalizeSafeColorValue(raw: string): string | null {
  const value = raw.trim().toLowerCase();
  if (SEMANTIC_COLORS.has(value)) return value;
  if (Object.hasOwn(COLOR_ALIASES, value)) return COLOR_ALIASES[value];
  if (HEX_COLOR_RE.test(value)) return value;
  return null;
}

const COLORABLE_TAGS = new Set(["span", "mark", "strong", "em", "b", "i"]);

interface HastNode {
  type?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function walkHast(node: HastNode, visitor: (el: HastNode) => void): void {
  if (node.type === "element") {
    visitor(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      walkHast(child, visitor);
    }
  }
}

/**
 * Eseguito PRIMA di `rehypeSanitize`: estrae eventuali `color` / `background-color`
 * sicuri da `style="..."` (o normalizza `data-color` / `data-bg`) su tag inline
 * consentiti, scartando qualsiasi altra proprietà CSS.
 */
function rehypeNormalizeSafeColors() {
  return (tree: HastNode) => {
    walkHast(tree, (el) => {
      if (!el.tagName || !COLORABLE_TAGS.has(el.tagName)) return;
      const props = el.properties;
      if (!props) return;

      const existingColor =
        typeof props.dataColor === "string"
          ? props.dataColor
          : typeof props["data-color"] === "string"
            ? props["data-color"]
            : undefined;
      if (existingColor !== undefined) {
        const normalized = normalizeSafeColorValue(existingColor);
        delete props["data-color"];
        if (normalized) {
          props.dataColor = normalized;
        } else {
          delete props.dataColor;
        }
      }

      const existingBg =
        typeof props.dataBg === "string"
          ? props.dataBg
          : typeof props["data-bg"] === "string"
            ? props["data-bg"]
            : undefined;
      if (existingBg !== undefined) {
        const normalized = normalizeSafeColorValue(existingBg);
        delete props["data-bg"];
        if (normalized) {
          props.dataBg = normalized;
        } else {
          delete props.dataBg;
        }
      }

      if (typeof props.style === "string") {
        const declarations = props.style.split(";");
        for (const decl of declarations) {
          const colonIdx = decl.indexOf(":");
          if (colonIdx === -1) continue;
          const propName = decl.slice(0, colonIdx).trim().toLowerCase();
          const propVal = decl.slice(colonIdx + 1).trim();
          const normalized = normalizeSafeColorValue(propVal);
          if (!normalized) continue;
          if (propName === "color" && props.dataColor === undefined) {
            props.dataColor = normalized;
          } else if (
            (propName === "background-color" || propName === "background") &&
            props.dataBg === undefined
          ) {
            props.dataBg = normalized;
          }
        }
      }
    });
  };
}

/**
 * Eseguito DOPO `rehypeSanitize`: per i soli valori hex già validati, espone
 * CSS custom properties (`--md-custom-color` / `--md-custom-bg`) evitando style
 * inline arbitrari.
 */
function rehypeApplyHexColors() {
  return (tree: HastNode) => {
    walkHast(tree, (el) => {
      if (!el.tagName || !COLORABLE_TAGS.has(el.tagName)) return;
      const props = el.properties;
      if (!props) return;

      const styles: string[] = [];
      if (typeof props.dataColor === "string" && HEX_COLOR_RE.test(props.dataColor)) {
        styles.push(`--md-custom-color: ${props.dataColor}`);
        props.dataColor = "custom";
      }
      if (typeof props.dataBg === "string" && HEX_COLOR_RE.test(props.dataBg)) {
        styles.push(`--md-custom-bg: ${props.dataBg}`);
        props.dataBg = "custom";
      }
      if (styles.length > 0) {
        props.style = styles.join("; ");
      }
    });
  };
}

/**
 * Schema di sanitizzazione basato su quello GitHub (`defaultSchema`) esteso
 * con i tag semantici/HTML comuni nelle risposte degli agenti e gli attributi
 * sicuri `data-color` / `data-bg` per il testo colorato inline.
 * Blocca tag attivi (`script`, `iframe`, `object`, `embed`, `form`, `style`,
 * `meta`, `link`, `base`) e tutti gli handler `on*`.
 */
const COLOR_ATTR_PATTERN = /^(?:blue|green|amber|red|purple|cyan|pink|muted|#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})$/;
const COLOR_ATTR_SPEC: [string, RegExp] = ["dataColor", COLOR_ATTR_PATTERN];
const BG_ATTR_SPEC: [string, RegExp] = ["dataBg", COLOR_ATTR_PATTERN];

const SANITIZE_SCHEMA: typeof defaultSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...(defaultSchema.tagNames ?? []),
      "mark",
      "u",
      "s",
      "small",
      "abbr",
      "figure",
      "figcaption",
      "section",
      "article",
      "aside",
      "header",
      "footer",
      "nav",
      "main",
    ]),
  ),
  attributes: {
    ...defaultSchema.attributes,
    a: [...(defaultSchema.attributes?.a ?? []), "title"],
    code: [...(defaultSchema.attributes?.code ?? []), ["className", /^language-[a-zA-Z0-9_+-]+$/]],
    div: [...(defaultSchema.attributes?.div ?? []), "align"],
    p: [...(defaultSchema.attributes?.p ?? []), "align"],
    span: [...(defaultSchema.attributes?.span ?? []), "title", COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    mark: [...(defaultSchema.attributes?.mark ?? []), COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    strong: [...(defaultSchema.attributes?.strong ?? []), COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    em: [...(defaultSchema.attributes?.em ?? []), COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    b: [...(defaultSchema.attributes?.b ?? []), COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    i: [...(defaultSchema.attributes?.i ?? []), COLOR_ATTR_SPEC, BG_ATTR_SPEC],
    abbr: ["title"],
    details: ["open"],
    td: ["colSpan", "rowSpan", "align"],
    th: ["colSpan", "rowSpan", "align", "scope"],
    img: ["src", "alt", "title", "width", "height", "loading"],
    input: [
      ...(defaultSchema.attributes?.input ?? []),
      ["type", "checkbox"],
      "checked",
      "disabled",
    ],
  },
  protocols: {
    ...defaultSchema.protocols,
    href: ["http", "https", "mailto", "file"],
    src: ["http", "https", "data"],
  },
  strip: [
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "form",
    "meta",
    "link",
    "base",
  ],
};

const REMARK_PLUGINS = [remarkGfm];
const REHYPE_PLUGINS_WITH_RAW = [
  rehypeRaw,
  rehypeNormalizeSafeColors,
  [rehypeSanitize, SANITIZE_SCHEMA] as const,
  rehypeApplyHexColors,
];
const REHYPE_PLUGINS_FAST = [[rehypeSanitize, SANITIZE_SCHEMA] as const];
const STREAM_MARKDOWN_THROTTLE_MS = 90;

function useThrottledStreamingValue(
  value: string,
  isStreaming: boolean,
  intervalMs = STREAM_MARKDOWN_THROTTLE_MS,
): string {
  const [throttled, setThrottled] = useState(value);
  const lastEmitRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const latestRef = useRef(value);
  latestRef.current = value;

  useEffect(() => {
    if (!isStreaming) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastEmitRef.current = Date.now();
      setThrottled(value);
      return;
    }

    const now = Date.now();
    const elapsed = now - lastEmitRef.current;
    if (elapsed >= intervalMs) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastEmitRef.current = now;
      setThrottled(value);
      return;
    }

    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        lastEmitRef.current = Date.now();
        setThrottled(latestRef.current);
      }, intervalMs - elapsed);
    }
  }, [value, isStreaming, intervalMs]);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  return isStreaming ? throttled : value;
}

function extractPlainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractPlainText).join("");
  }
  if (node && typeof node === "object" && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return extractPlainText(props?.children);
  }
  return "";
}

function CodeBlock({
  language,
  children,
}: {
  language?: string;
  children: ReactNode;
}) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const raw = extractPlainText(children).replace(/\n$/, "");
    try {
      await navigator.clipboard.writeText(raw);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1600);
    } catch {
      // Clipboard API non disponibile o negata: ignora silenziosamente.
    }
  };

  return (
    <div className="md-code-wrap">
      <div className="md-code-header">
        <span className="md-code-lang">{language ?? "code"}</span>
        <button
          type="button"
          className="md-code-copy"
          onClick={handleCopy}
          aria-label={t.message.copyCodeAriaLabel}
        >
          {copied ? (
            <>
              <Check size={12} aria-hidden="true" />
              <span>{t.common.copied}</span>
            </>
          ) : (
            <>
              <Copy size={12} aria-hidden="true" />
              <span>{t.common.copy}</span>
            </>
          )}
        </button>
      </div>
      <pre className="code-block">
        <code>{children}</code>
      </pre>
    </div>
  );
}

type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

const CALLOUT_ICON: Record<CalloutKind, typeof Info> = {
  note: Info,
  tip: Lightbulb,
  important: MessageSquareWarning,
  warning: AlertTriangle,
  caution: OctagonAlert,
};

const CALLOUT_MARKER_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\r?\n|[ \t]+|$)/i;

function isSafeExternalHref(href: string | undefined): href is string {
  if (!href) return false;
  return /^(https?:|mailto:)/i.test(href.trim());
}

function isHashHref(href: string | undefined): boolean {
  return Boolean(href && href.trim().startsWith("#"));
}

function isLocalFileHref(href: string | undefined): href is string {
  if (!href) return false;
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("#")) return false;
  if (trimmed.startsWith("//") || trimmed.startsWith("\\\\")) return false;
  if (/^file:\/\//i.test(trimmed)) {
    const afterScheme = trimmed.slice(7);
    if (afterScheme.startsWith("/")) return true;
    return /^localhost\//i.test(afterScheme);
  }
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) return true;
  // Rifiuta qualsiasi altro schema URI (es. javascript:, data:, vbscript:, ftp:, http:, mailto:).
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return false;
  return true;
}

function MarkdownLink({
  href,
  title,
  children,
  onClick,
  onAuxClick,
  target: _target,
  rel: _rel,
  className: _className,
  ...props
}: ComponentPropsWithoutRef<"a"> & ExtraProps) {
  const cwd = useContext(MessageLinkCwdContext);
  const safeExternal = isSafeExternalHref(href);
  const hashOnly = isHashHref(href);
  const localFile = !safeExternal && isLocalFileHref(href);
  const safeHref = safeExternal || hashOnly || localFile ? href : undefined;
  const hintTitle =
    safeExternal || localFile
      ? `${title ? `${title} — ` : ""}${safeHref} (Ctrl+Click)`
      : title;

  return (
    <a
      {...props}
      href={safeHref}
      title={hintTitle}
      target={safeExternal ? "_blank" : undefined}
      rel={safeExternal ? "noopener noreferrer" : undefined}
      data-link-kind={safeExternal ? "external" : localFile ? "file" : undefined}
      className="md-link"
      onAuxClick={(e) => {
        onAuxClick?.(e);
        if (!hashOnly) {
          e.preventDefault();
        }
      }}
      onClick={(e) => {
        onClick?.(e);
        if (e.defaultPrevented || hashOnly) return;
        e.preventDefault();
        if (!(e.ctrlKey || e.metaKey)) return;
        if (safeExternal) {
          void ipc.openExternalUrl(href).catch((err) => {
            console.error("Failed to open external URL:", href, err);
          });
        } else if (localFile && href) {
          void ipc.openLocalPath(href, cwd).catch((err) => {
            console.error("Failed to open local path:", href, err);
          });
        }
      }}
    >
      {children}
    </a>
  );
}

/**
 * Rileva eventuali alert in stile GitHub (`> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`,
 * `> [!WARNING]`, `> [!CAUTION]`) nel primo paragrafo di una blockquote e restituisce
 * il tipo riconosciuto insieme ai nodi figli ripuliti dal marker.
 */
function parseBlockquoteCallout(children: ReactNode): {
  kind: CalloutKind;
  body: ReactNode;
} | null {
  const childArray = Children.toArray(children);
  const firstContentIdx = childArray.findIndex(
    (node) => !(typeof node === "string" && node.trim() === ""),
  );
  if (firstContentIdx === -1) return null;

  const first = childArray[firstContentIdx];
  if (!isValidElement<{ children?: ReactNode }>(first) || first.type !== "p") {
    return null;
  }

  const pChildren = Children.toArray(first.props.children);
  if (pChildren.length === 0) return null;

  const firstPNode = pChildren[0];
  if (typeof firstPNode !== "string") return null;

  const match = firstPNode.match(CALLOUT_MARKER_RE);
  if (!match) return null;

  const kind = match[1].toLowerCase() as CalloutKind;
  const remainder = firstPNode.slice(match[0].length);
  const restPChildren = pChildren.slice(1);

  // Rimuove un eventuale `<br>` immediatamente dopo `[!TYPE]`.
  if (
    remainder === "" &&
    restPChildren.length > 0 &&
    isValidElement(restPChildren[0]) &&
    restPChildren[0].type === "br"
  ) {
    restPChildren.shift();
  }

  const nextPChildren: ReactNode[] = [];
  if (remainder.length > 0) {
    nextPChildren.push(remainder);
  }
  nextPChildren.push(...restPChildren);

  const hasFirstParagraphContent = nextPChildren.some((n) =>
    typeof n === "string" ? n.trim().length > 0 : true,
  );

  const updated = [...childArray];
  if (hasFirstParagraphContent) {
    updated[firstContentIdx] = cloneElement(
      first as ReactElement<{ children?: ReactNode }>,
      undefined,
      nextPChildren,
    );
  } else {
    updated.splice(firstContentIdx, 1);
  }

  return { kind, body: updated };
}

function BlockquoteWithCallout({
  children,
  ...props
}: ComponentPropsWithoutRef<"blockquote">) {
  const { t } = useI18n();
  const callout = parseBlockquoteCallout(children);
  if (callout) {
    const Icon = CALLOUT_ICON[callout.kind];
    const label = t.message.callout[callout.kind];
    return (
      <aside
        className={`md-callout md-callout-${callout.kind}`}
        role="note"
        aria-label={label}
      >
        <div className="md-callout-title">
          <Icon size={14} aria-hidden="true" />
          <span>{label}</span>
        </div>
        <div className="md-callout-body">{callout.body}</div>
      </aside>
    );
  }
  return <blockquote {...props}>{children}</blockquote>;
}

const MARKDOWN_COMPONENTS: Components = {
  pre({ children }) {
    // Estrae eventuale classe `language-*` dal `<code>` figlio generato da react-markdown.
    const child = Array.isArray(children) ? children[0] : children;
    let language: string | undefined;
    let codeChildren: ReactNode = children;

    if (child && typeof child === "object" && "props" in child) {
      const codeProps = (
        child as { props?: { className?: string; children?: ReactNode } }
      ).props;
      const match = codeProps?.className?.match(/language-([a-zA-Z0-9_+-]+)/);
      if (match) {
        language = match[1];
      }
      if (codeProps?.children !== undefined) {
        codeChildren = codeProps.children;
      }
    }

    return <CodeBlock language={language}>{codeChildren}</CodeBlock>;
  },

  code({
    node: _node,
    className,
    children,
    ...props
  }: ComponentPropsWithoutRef<"code"> & ExtraProps) {
    const safeLangClass = className
      ?.split(/\s+/)
      .filter((tok) => /^language-[a-zA-Z0-9_+-]+$/.test(tok))
      .join(" ");
    return (
      <code className={safeLangClass ? `${safeLangClass} inline-code` : "inline-code"} {...props}>
        {children}
      </code>
    );
  },

  a(props: ComponentPropsWithoutRef<"a"> & ExtraProps) {
    return <MarkdownLink {...props} />;
  },

  blockquote({
    node: _node,
    children,
    ...props
  }: ComponentPropsWithoutRef<"blockquote"> & ExtraProps) {
    return <BlockquoteWithCallout {...props}>{children}</BlockquoteWithCallout>;
  },

  table({
    node: _node,
    children,
    ...props
  }: ComponentPropsWithoutRef<"table"> & ExtraProps) {
    return (
      <div className="md-table-wrap">
        <table className="md-table" {...props}>
          {children}
        </table>
      </div>
    );
  },

  img({
    node: _node,
    src,
    alt,
    title,
    ...props
  }: ComponentPropsWithoutRef<"img"> & ExtraProps) {
    return (
      <img
        {...props}
        src={src}
        alt={alt ?? ""}
        title={title}
        loading="lazy"
        className="md-img"
      />
    );
  },

  input({
    node: _node,
    type,
    checked,
    ...props
  }: ComponentPropsWithoutRef<"input"> & ExtraProps) {
    if (type === "checkbox") {
      return (
        <input
          {...props}
          type="checkbox"
          checked={Boolean(checked)}
          disabled
          readOnly
        />
      );
    }
    return <input {...props} type={type} disabled readOnly />;
  },
};

function markdownUrlTransform(value: string): string {
  const trimmed = value.trim();
  if (/^file:\/\//i.test(trimmed) || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return trimmed;
  }
  return defaultUrlTransform(value);
}

export const RichMessageContent = memo(function RichMessageContent({
  content,
  isStreaming,
  cwd,
}: RichMessageContentProps) {
  const throttledContent = useThrottledStreamingValue(content, Boolean(isStreaming));
  const displayContent = useMemo(
    () => stripMascotEmotionTokens(throttledContent),
    [throttledContent],
  );
  const rehypePlugins = displayContent.includes("<")
    ? REHYPE_PLUGINS_WITH_RAW
    : REHYPE_PLUGINS_FAST;
  return (
    <MessageLinkCwdContext.Provider value={cwd}>
      <div className="msg-markdown">
        <ReactMarkdown
          remarkPlugins={REMARK_PLUGINS}
          rehypePlugins={rehypePlugins as never}
          urlTransform={markdownUrlTransform}
          components={MARKDOWN_COMPONENTS}
        >
          {displayContent}
        </ReactMarkdown>
        {isStreaming && content.length > 0 && (
          <span className="stream-cursor" aria-hidden="true" />
        )}
      </div>
    </MessageLinkCwdContext.Provider>
  );
});
