/**
 * Pure Markdown parsing helpers.
 *
 * `core/markdown` is the runtime-agnostic seam that turns a note's canonical
 * Markdown content into a small, structured document model. It is pure: no Node,
 * no DOM, no Markdown library — just string in, model out. The rich/`live`
 * rendering (and serialization back to Markdown) is the {@link EditorComponent}'s
 * job in `@stout/ui`; this module is what the editor (and tests) parse against.
 *
 * Scope for this slice (see `docs/adr/0002-editor-seam-and-tiptap.md`): the block
 * grammar Stout's editor renders today — headings, paragraphs, fenced code
 * blocks, bullet lists, GFM pipe tables, and task lists (checkboxes) — plus a minimal
 * inline grammar (`**bold**`, `*italic*`, `` `code` ``, `~~strikethrough~~`,
 * `==highlight==`, and `[[wikilinks]]`).
 * Nested lists are flattened to a single level and other constructs degrade to
 * paragraphs; richer grammar lands in later slices.
 */

/** A heading level, `#` (1) through `######` (6). */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * An inline formatting mark applied to a run of text.
 *
 * The emphasis marks (`bold`, `italic`, `strikethrough`, `highlight`) are
 * mutually exclusive in the canonical grammar: a run carries at most one of
 * them, and `code` wins over all of them (a code span is literal text).
 * See `docs/adr/0018-emphasis-marks-strikethrough-and-highlight.md`.
 */
export type InlineMark =
  | "bold"
  | "italic"
  | "code"
  | "strikethrough"
  | "highlight";

/**
 * A `[[wikilink]]` to another note by its **title** (see `core/wikilink`).
 *
 * Written `[[Target]]` or `[[Target|Alias]]`: `target` is the note title to
 * resolve, `alias` (when present) is the text to display instead. The link is
 * resolved to a note `path` by `core/wikilink`; this module only parses the
 * syntax out of the Markdown.
 */
export interface WikiLink {
  /** The note title this link points at (`[[target]]`). */
  target: string;
  /** Display text override, if the link was written `[[target|alias]]`. */
  alias?: string;
}

/** A run of inline text with zero or more formatting marks. */
export interface MarkdownSpan {
  /** The literal text of the run (delimiters already stripped). */
  text: string;
  /** Formatting marks applied to this run. */
  marks: InlineMark[];
  /**
   * Set when this span is a `[[wikilink]]`. The span's `text` stays the **literal**
   * `[[…]]` source (so it round-trips through serialization unchanged); `link`
   * carries the parsed target/alias for the editor to render and resolve.
   */
  link?: WikiLink;
}

/** A single checkbox item in a task list. */
export interface TaskItem {
  /** Whether the box is ticked (`[x]`) or empty (`[ ]`). */
  checked: boolean;
  /** Raw inline Markdown of the item (parse with {@link parseInline}). */
  text: string;
}

/** GFM alignment, one value per table column. */
export type TableAlign = "none" | "left" | "center" | "right";

/** A top-level block in a parsed note. */
export type MarkdownBlock =
  | { type: "heading"; level: HeadingLevel; text: string }
  | { type: "paragraph"; text: string }
  | { type: "codeBlock"; language?: string; text: string }
  | { type: "bulletList"; items: string[] }
  | { type: "taskList"; items: TaskItem[] }
  | { type: "table"; header: string[]; align: TableAlign[]; rows: string[][] };

/**
 * Parsed YAML **frontmatter** — the small, supported subset Stout understands.
 *
 * Stout notes may open with a `---`-fenced YAML block carrying structured
 * metadata. This module parses only a deliberately tiny subset (no nested maps,
 * no anchors) so it stays pure and dependency-free: `title`, a `tags` list
 * (flow `[a, b]` or block `- a` form), `created`/`updated` dates (kept verbatim
 * as strings), an integer `order` sibling sort key, and any other `key: value`
 * scalars preserved in {@link extra} so unknown fields round-trip untouched.
 */
export interface Frontmatter {
  /** `title:` — overrides the note's derived display title when present. */
  title?: string;
  /** `tags:` — rendered as chips on the note; empty array when absent. */
  tags: string[];
  /** `created:` date, kept verbatim as written. */
  created?: string;
  /** `updated:` date, kept verbatim as written. */
  updated?: string;
  /**
   * `order:` — the note's position among its siblings in the note tree.
   *
   * An explicit integer sort key: siblings that carry an `order` sort by it
   * (ascending) and come before siblings without one, which keep the
   * alphabetical fallback. Absent means "no explicit position" — the default —
   * so a note that never took part in a reorder keeps today's behavior.
   */
  order?: number;
  /** Any other recognized `key: value` scalars, preserved so they round-trip. */
  extra?: Record<string, string>;
}

/** A parsed note: optional frontmatter plus an ordered list of top-level blocks. */
export interface MarkdownDocument {
  blocks: MarkdownBlock[];
  /**
   * Parsed YAML frontmatter, present only when the note opened with a non-empty
   * `---` block. Absent (rather than empty) so notes without metadata keep the
   * bare `{ blocks }` shape they had before frontmatter support.
   */
  frontmatter?: Frontmatter;
}

/** The result of splitting a note into its {@link Frontmatter} and Markdown body. */
export interface ParsedFrontmatter {
  /** Parsed frontmatter, or absent when the note has none (or an empty block). */
  frontmatter?: Frontmatter;
  /** The Markdown body after the closing `---` fence (or the whole input). */
  body: string;
}

const HEADING = /^(#{1,6})\s+(.*)$/u;
const TASK_ITEM = /^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/u;
const BULLET_ITEM = /^\s*[-*+]\s+(.*)$/u;
const CODE_FENCE = /^(`{3,}|~{3,})([^`]*)$/u;

/** Split the table escaping layer, leaving raw inline Markdown in each cell. */
function tableCells(line: string): { cells: string[]; hasPipe: boolean } {
  const source = line.trim();
  const cells: string[] = [];
  let cell = "";
  let hasPipe = false;
  let trailingPipe = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char === "\\" && source[i + 1] === "|") {
      cell += source[++i];
      trailingPipe = false;
    } else if (char === "|") {
      if (i !== 0) cells.push(cell.trim());
      cell = "";
      hasPipe = true;
      trailingPipe = true;
    } else {
      cell += char;
      trailingPipe = false;
    }
  }
  if (!trailingPipe) cells.push(cell.trim());
  if (cells.length === 0 && hasPipe) cells.push("");
  return { cells, hasPipe };
}

function tableStart(
  lines: string[],
  index: number,
): { header: string[]; align: TableAlign[] } | null {
  const header = tableCells(lines[index]);
  const delimiter = tableCells(lines[index + 1] ?? "").cells;
  if (
    !header.hasPipe || header.cells.length !== delimiter.length ||
    !delimiter.every((cell) => /^:?-+:?$/u.test(cell))
  ) return null;
  return {
    header: header.cells,
    align: delimiter.map((cell): TableAlign => {
      if (cell.startsWith(":")) return cell.endsWith(":") ? "center" : "left";
      return cell.endsWith(":") ? "right" : "none";
    }),
  };
}

function startsOtherBlock(line: string): boolean {
  return HEADING.test(line) || TASK_ITEM.test(line) || BULLET_ITEM.test(line) || CODE_FENCE.test(line);
}

/**
 * Parse a note's Markdown into the {@link MarkdownDocument} block model.
 *
 * Pure and deterministic. Splits optional leading YAML {@link Frontmatter} off
 * the front (see {@link parseFrontmatter}) and parses the remaining body into
 * blocks. Inline content of each block is kept as raw Markdown; call
 * {@link parseInline} to resolve it into formatted spans.
 */
export function parseMarkdown(markdown: string): MarkdownDocument {
  const { frontmatter, body } = parseFrontmatter(markdown);
  const blocks = parseBlocks(body);
  return frontmatter ? { blocks, frontmatter } : { blocks };
}

/** Parse a frontmatter-free Markdown body into its ordered top-level blocks. */
function parseBlocks(markdown: string): MarkdownBlock[] {
  const normalized = markdown.replace(/\r\n?/gu, "\n");
  const lines = normalized.split("\n");
  const hadTrailingNewline = normalized.endsWith("\n");
  const blocks: MarkdownBlock[] = [];

  let paragraph: string[] = [];
  let listKind: "task" | "bullet" | null = null;
  let taskItems: TaskItem[] = [];
  let bulletItems: string[] = [];
  let codeFence: { marker: "`" | "~"; length: number; language?: string } | null =
    null;
  let codeLines: string[] = [];

  const flushParagraph = (): void => {
    if (paragraph.length > 0) {
      blocks.push({ type: "paragraph", text: paragraph.join(" ").trim() });
      paragraph = [];
    }
  };
  const flushList = (): void => {
    if (listKind === "task" && taskItems.length > 0) {
      blocks.push({ type: "taskList", items: taskItems });
      taskItems = [];
    } else if (listKind === "bullet" && bulletItems.length > 0) {
      blocks.push({ type: "bulletList", items: bulletItems });
      bulletItems = [];
    }
    listKind = null;
  };
  const flush = (): void => {
    flushParagraph();
    flushList();
  };

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (codeFence) {
      if (isClosingCodeFence(line, codeFence)) {
        blocks.push({
          type: "codeBlock",
          language: codeFence.language,
          text: codeLines.join("\n"),
        });
        codeFence = null;
        codeLines = [];
      } else {
        codeLines.push(line);
      }
      continue;
    }

    if (line.trim() === "") {
      flush();
      continue;
    }

    const openingFence = parseOpeningCodeFence(line);
    if (openingFence) {
      flush();
      codeFence = openingFence;
      codeLines = [];
      continue;
    }

    const table = tableStart(lines, index);
    if (table) {
      flush();
      index++; // delimiter
      const rows: string[][] = [];
      while (index + 1 < lines.length) {
        const next = lines[index + 1];
        if (!next.trim() || startsOtherBlock(next)) break;
        const row = tableCells(next);
        if (!row.hasPipe && table.header.length !== 1) break;
        rows.push(row.cells);
        index++;
      }
      // Pad short rows, and retain surplus cells rather than silently dropping data.
      const width = Math.max(table.header.length, ...rows.map((row) => row.length));
      const pad = (row: string[]): string[] => Array.from({ length: width }, (_, i) => row[i] ?? "");
      blocks.push({
        type: "table",
        header: pad(table.header),
        align: Array.from({ length: width }, (_, i) => table.align[i] ?? "none"),
        rows: rows.map(pad),
      });
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      blocks.push({
        type: "heading",
        level: heading[1].length as HeadingLevel,
        text: heading[2].trim(),
      });
      continue;
    }

    const task = TASK_ITEM.exec(line);
    if (task) {
      flushParagraph();
      if (listKind === "bullet") flushList();
      listKind = "task";
      taskItems.push({ checked: task[1].toLowerCase() === "x", text: task[2].trim() });
      continue;
    }

    const bullet = BULLET_ITEM.exec(line);
    if (bullet) {
      flushParagraph();
      if (listKind === "task") flushList();
      listKind = "bullet";
      bulletItems.push(bullet[1].trim());
      continue;
    }

    // Anything else is paragraph prose; a list cannot continue through it.
    flushList();
    paragraph.push(line.trim());
  }

  flush();
  if (codeFence) {
    if (hadTrailingNewline && codeLines.at(-1) === "") codeLines.pop();
    blocks.push({
      type: "codeBlock",
      language: codeFence.language,
      text: codeLines.join("\n"),
    });
  }
  return blocks;
}

function parseOpeningCodeFence(
  line: string,
): { marker: "`" | "~"; length: number; language?: string } | null {
  const match = CODE_FENCE.exec(line);
  if (!match) return null;
  const fence = match[1];
  const marker = fence[0] as "`" | "~";
  const info = match[2].trim();
  const language = info === "" ? undefined : info.split(/\s+/u, 1)[0];
  return { marker, length: fence.length, language };
}

function isClosingCodeFence(
  line: string,
  fence: { marker: "`" | "~"; length: number },
): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fence.length) return false;
  if (!trimmed.split("").every((char) => char === fence.marker)) return false;
  return trimmed.length >= fence.length;
}

/**
 * Split a note's raw bytes into optional leading {@link Frontmatter} and the
 * Markdown body that follows it.
 *
 * Recognizes a YAML frontmatter block only when the very first line is exactly
 * `---` and a later line is exactly `---` (the closing fence); everything
 * between is parsed as the supported YAML subset and everything after is the
 * body. With no opening/closing fence the whole input is the body and no
 * frontmatter is returned. An empty metadata block (`---\n---`) yields no
 * frontmatter either, so it canonicalizes away. Pure and deterministic.
 */
export function parseFrontmatter(markdown: string): ParsedFrontmatter {
  const normalized = markdown.replace(/\r\n?/gu, "\n");
  const lines = normalized.split("\n");
  if (lines[0] !== "---") return { body: normalized };

  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i] === "---") {
      close = i;
      break;
    }
  }
  if (close === -1) return { body: normalized };

  const frontmatter = parseFrontmatterBody(lines.slice(1, close));
  // Strip the single blank line conventionally separating metadata from prose.
  const body = lines.slice(close + 1).join("\n").replace(/^\n+/u, "");
  return isFrontmatterEmpty(frontmatter) ? { body } : { frontmatter, body };
}

/** Matches a `key: value` scalar line; group 1 is the key, group 2 the value. */
const FRONTMATTER_ENTRY = /^([A-Za-z0-9_-]+):\s*(.*)$/u;
/** Matches a `  - item` block-sequence entry under a `tags:` key. */
const SEQUENCE_ITEM = /^\s*-\s+(.*)$/u;

/** Parse the inner lines of a frontmatter block into a {@link Frontmatter}. */
function parseFrontmatterBody(lines: string[]): Frontmatter {
  const frontmatter: Frontmatter = { tags: [] };
  const extra: Record<string, string> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    // Skip blank lines and full-line `#` comments.
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;

    const entry = FRONTMATTER_ENTRY.exec(line);
    if (!entry) continue;
    const key = entry[1];
    const value = entry[2].trim();

    if (key === "tags") {
      if (value === "") {
        // Block sequence: consume the following `- item` lines.
        const items: string[] = [];
        while (i + 1 < lines.length && SEQUENCE_ITEM.test(lines[i + 1])) {
          i += 1;
          items.push(unquote((SEQUENCE_ITEM.exec(lines[i]) as RegExpExecArray)[1].trim()));
        }
        frontmatter.tags = items.filter((tag) => tag.length > 0);
      } else {
        frontmatter.tags = parseFlowSequence(value);
      }
    } else if (key === "title") {
      frontmatter.title = unquote(value);
    } else if (key === "created") {
      frontmatter.created = unquote(value);
    } else if (key === "updated") {
      frontmatter.updated = unquote(value);
    } else if (key === "order") {
      const raw = unquote(value);
      const parsed = Number.parseInt(raw, 10);
      if (raw !== "" && Number.isFinite(parsed)) {
        frontmatter.order = parsed;
      } else {
        // Not an integer — keep it verbatim so it still round-trips.
        extra[key] = raw;
      }
    } else {
      extra[key] = unquote(value);
    }
  }

  if (Object.keys(extra).length > 0) frontmatter.extra = extra;
  return frontmatter;
}

/**
 * Parse a flow sequence `[a, b]` (or a bare `a, b` list) into trimmed items.
 *
 * Quote-aware: a quoted item may contain commas (`["a, b", c]`), and the
 * surrounding quotes are stripped. Empty items are dropped.
 */
function parseFlowSequence(value: string): string[] {
  const inner = value.replace(/^\[/u, "").replace(/\]$/u, "");
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (const ch of inner) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ",") {
      items.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  items.push(current.trim());
  return items.filter((item) => item.length > 0);
}

/** Strip a single layer of matching single/double quotes, if present. */
function unquote(value: string): string {
  if (value.length >= 2) {
    const first = value[0];
    const last = value[value.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return value.slice(1, -1);
    }
  }
  return value;
}

/** Whether a frontmatter block carries no metadata worth serializing. */
function isFrontmatterEmpty(frontmatter: Frontmatter): boolean {
  return (
    frontmatter.title === undefined &&
    frontmatter.created === undefined &&
    frontmatter.updated === undefined &&
    frontmatter.order === undefined &&
    frontmatter.tags.length === 0 &&
    frontmatter.extra === undefined
  );
}

// A `[[wikilink]]` is matched first and atomically, so its inner text is never
// re-interpreted as bold/italic/code. Group map: 1 `[[`, 2 link inner, 3 code
// fence (backref `\3`), 4 code text, 5 `**`, 6 bold text, 7 `*`, 8 italic text,
// 9 `~~`, 10 strikethrough text, 11 `==`, 12 highlight text.
const INLINE =
  /(\[\[)([^\]\n]+?)\]\]|(`+)([^`]+?)\3|(\*\*)([^*]+?)\*\*|(\*)([^*]+?)\*|(~~)([^~]+?)~~|(==)([^=]+?)==/su;

/** Pattern matching a single `[[wikilink]]`; group 1 is the inner `target|alias`. */
const WIKILINK = /\[\[([^\]\n]+?)\]\]/gu;

/**
 * Parse the inner text of a `[[wikilink]]` (`target` or `target|alias`) into a
 * {@link WikiLink}, or `null` when the target is empty (so `[[ ]]` is not a link).
 * Pure: the syntax only — resolution to a note `path` lives in `core/wikilink`.
 */
export function parseWikiLink(inner: string): WikiLink | null {
  const pipe = inner.indexOf("|");
  const target = (pipe === -1 ? inner : inner.slice(0, pipe)).trim();
  if (target === "") return null;
  const alias = pipe === -1 ? "" : inner.slice(pipe + 1).trim();
  return alias ? { target, alias } : { target };
}

/**
 * Extract every `[[wikilink]]` from a note's Markdown, in document order.
 *
 * Pure and global: scans the whole string (across blocks), skipping empty-target
 * `[[ ]]`. This is the link-graph's parsing primitive — `core/wikilink` resolves
 * each {@link WikiLink} to a note and detects broken links from the result.
 */
export function extractWikiLinks(markdown: string): WikiLink[] {
  const links: WikiLink[] = [];
  const normalized = markdown.replace(/\r\n?/gu, "\n");
  const { body } = parseFrontmatter(normalized);
  // Table cells have already shed their escaping layer. Scanning the stored
  // bytes directly would read [[Home\|Alias]] as a target ending in a backslash.
  const sources = [normalized.slice(0, normalized.length - body.length),
    ...parseBlocks(body).flatMap((block) => block.type === "table"
      ? [...block.header, ...block.rows.flat()]
      : [serializeBlock(block)]),
  ];
  for (const source of sources) {
    for (const match of source.matchAll(WIKILINK)) {
      const link = parseWikiLink(match[1]);
      if (link) links.push(link);
    }
  }
  return links;
}

/**
 * Resolve a run of inline Markdown into formatted {@link MarkdownSpan spans}.
 *
 * Supports `**bold**`, `*italic*`, `` `code` ``, `~~strikethrough~~`,
 * `==highlight==`, and `[[wikilinks]]`; marks are not nested or combined. A
 * wikilink span keeps the literal `[[…]]` as its `text` (so it serializes back
 * unchanged) and carries the parsed {@link WikiLink} in `link`. Always returns at least one span (possibly empty) so callers can map
 * directly to editor text nodes.
 */
export function parseInline(text: string): MarkdownSpan[] {
  const spans: MarkdownSpan[] = [];
  let plain = "";
  let rest = text;

  const pushPlain = (): void => {
    if (plain.length > 0) {
      spans.push({ text: plain, marks: [] });
      plain = "";
    }
  };

  while (rest.length > 0) {
    const match = INLINE.exec(rest);
    if (!match) {
      plain += rest;
      break;
    }
    plain += rest.slice(0, match.index);
    if (match[1] !== undefined) {
      const link = parseWikiLink(match[2]);
      if (link) {
        pushPlain();
        // Keep the literal `[[…]]` so it round-trips; carry the parsed link.
        spans.push({ text: match[0], marks: [], link });
      } else {
        // Empty-target `[[ ]]` isn't a link; treat it as plain text.
        plain += match[0];
      }
    } else if (match[3] !== undefined) {
      pushPlain();
      spans.push({ text: match[4], marks: ["code"] });
    } else if (match[5] !== undefined) {
      pushPlain();
      spans.push({ text: match[6], marks: ["bold"] });
    } else if (match[7] !== undefined) {
      pushPlain();
      spans.push({ text: match[8], marks: ["italic"] });
    } else if (match[9] !== undefined) {
      pushPlain();
      spans.push({ text: match[10], marks: ["strikethrough"] });
    } else {
      pushPlain();
      spans.push({ text: match[12], marks: ["highlight"] });
    }
    rest = rest.slice(match.index + match[0].length);
  }
  pushPlain();

  if (spans.length === 0) spans.push({ text: "", marks: [] });
  return spans;
}

/** Flatten formatted spans back to their plain text (drops marks). */
export function spansToPlainText(spans: MarkdownSpan[]): string {
  return spans.map((span) => span.text).join("");
}

/** Serialize a single block to its one-or-more canonical Markdown lines. */
function serializeBlock(block: MarkdownBlock): string {
  switch (block.type) {
    case "heading":
      return `${"#".repeat(block.level)} ${block.text}`;
    case "paragraph":
      return block.text;
    case "codeBlock":
      return serializeCodeBlock(block.text, block.language);
    case "table": {
      const width = Math.max(block.header.length, ...block.rows.map((row) => row.length));
      if (width === 0) return "";
      const row = (cells: string[]): string => `| ${Array.from({ length: width }, (_, i) =>
        (cells[i] ?? "").replace(/\r\n?|\n/gu, " ").trim()
          .replace(/\|/gu, "\\|"),
      ).join(" | ")} |`;
      const delimiters: Record<TableAlign, string> = {
        none: "---", left: ":---", center: ":---:", right: "---:",
      };
      return [row(block.header), `| ${Array.from({ length: width }, (_, i) =>
        delimiters[block.align[i] ?? "none"]).join(" | ")} |`, ...block.rows.map(row)].join("\n");
    }
    case "bulletList":
      return block.items.map((item) => `- ${item}`).join("\n");
    case "taskList":
      return block.items
        .map((item) => `- [${item.checked ? "x" : " "}] ${item.text}`)
        .join("\n");
  }
}

/**
 * Serialize a parsed note back to **canonical** CommonMark + GFM.
 *
 * This is the inverse of {@link parseMarkdown} and the heart of "Markdown is the
 * canonical representation": the same logical content always yields byte-identical
 * Markdown, so saving an edit produces a stable, diff-friendly file. The output is:
 *
 * - ATX headings (`#`…`######` + a single space),
 * - one blank line between blocks,
 * - fenced code blocks using backticks and an optional language tag,
 * - `-` bullet markers, `- [x]`/`- [ ]` GFM task markers,
 * - a single trailing newline (and the empty string for an empty note).
 *
 * It is **deterministic** (no ambient state) and **idempotent**: feeding the
 * result back through {@link parseMarkdown} and serializing again is byte-stable
 * (`serialize(parse(serialize(x))) === serialize(x)`). Inline content is emitted
 * verbatim except for the table escaping layer. Callers should pass the model
 * produced by {@link parseMarkdown} (whose block text is already single-line and normalized).
 *
 * When the document carries non-empty {@link Frontmatter}, a canonical `---`
 * YAML block is emitted first (one blank line separating it from the body), so
 * structured metadata round-trips through the same canonicalization.
 */
export function serializeMarkdown(
  input: MarkdownDocument | MarkdownBlock[],
): string {
  const blocks = Array.isArray(input) ? input : input.blocks;
  const frontmatter = Array.isArray(input) ? undefined : input.frontmatter;
  const body = blocks.map(serializeBlock).join("\n\n").trim();
  const fence =
    frontmatter && !isFrontmatterEmpty(frontmatter)
      ? serializeFrontmatter(frontmatter)
      : "";

  if (fence === "") return body.length > 0 ? `${body}\n` : "";
  return body.length > 0 ? `${fence}\n${body}\n` : fence;
}

function serializeCodeBlock(text: string, language?: string): string {
  const fence = codeFenceFor(text);
  const info = language ? `${fence}${language}` : fence;
  return `${info}\n${text}\n${fence}`;
}

function codeFenceFor(text: string): string {
  const matches = text.match(/`+/gu) ?? [];
  const longest = matches.reduce((max, run) => Math.max(max, run.length), 0);
  return "`".repeat(Math.max(3, longest + 1));
}

/** Serialize {@link Frontmatter} to a canonical `---`-fenced YAML block. */
function serializeFrontmatter(frontmatter: Frontmatter): string {
  const lines = ["---"];
  if (frontmatter.title !== undefined) {
    lines.push(`title: ${quoteScalar(frontmatter.title)}`);
  }
  if (frontmatter.created !== undefined) {
    lines.push(`created: ${quoteScalar(frontmatter.created)}`);
  }
  if (frontmatter.updated !== undefined) {
    lines.push(`updated: ${quoteScalar(frontmatter.updated)}`);
  }
  if (frontmatter.order !== undefined) {
    lines.push(`order: ${frontmatter.order}`);
  }
  if (frontmatter.extra) {
    for (const key of Object.keys(frontmatter.extra).sort()) {
      lines.push(`${key}: ${quoteScalar(frontmatter.extra[key])}`);
    }
  }
  if (frontmatter.tags.length > 0) {
    lines.push(`tags: [${frontmatter.tags.map(quoteTag).join(", ")}]`);
  }
  lines.push("---");
  return `${lines.join("\n")}\n`;
}

/** Characters that, leading a scalar, force quoting to stay unambiguous YAML. */
const SPECIAL_LEADING = /^[\s#\-?:,[\]{}&*!|>%@`"']/u;

/** Whether a scalar value must be quoted to survive a parse round-trip. */
function needsQuoting(value: string): boolean {
  return (
    value === "" ||
    value !== value.trim() ||
    SPECIAL_LEADING.test(value) ||
    value.includes(": ") ||
    value.includes(" #")
  );
}

/** Quote a scalar when needed, preferring double quotes (single if it has `"`). */
function quoteScalar(value: string): string {
  if (!needsQuoting(value)) return value;
  return value.includes('"') ? `'${value}'` : `"${value}"`;
}

/** Quote a tag when it contains list punctuation or other ambiguous characters. */
function quoteTag(tag: string): string {
  if (needsQuoting(tag) || /[,[\]]/u.test(tag)) {
    return tag.includes('"') ? `'${tag}'` : `"${tag}"`;
  }
  return tag;
}

/**
 * Canonicalize arbitrary Markdown: parse it and re-serialize it to the one
 * **canonical** CommonMark + GFM form (`serializeMarkdown ∘ parseMarkdown`).
 *
 * This is the single round-trip used everywhere a note's bytes are persisted —
 * commit-on-save ({@link writeNote}) and autosave-to-wip (`core/sync`) — so the
 * same logical content always lands as byte-identical Markdown. Because
 * {@link serializeMarkdown} is deterministic and idempotent, canonicalizing an
 * already-canonical string is a no-op (`canonicalize(canonicalize(x)) ===
 * canonicalize(x)`), making it safe to apply more than once along the save path.
 */
export function canonicalizeMarkdown(markdown: string): string {
  return serializeMarkdown(parseMarkdown(markdown));
}
