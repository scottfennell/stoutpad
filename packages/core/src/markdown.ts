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
 * `==highlight==`, `++underline++`, and `[[wikilinks]]`). The emphasis marks combine: the
 * grammar nests them (`**bold *italic***`) and `serializeInline` writes the
 * canonical form back out.
 * Nested lists are flattened to a single level and other constructs degrade to
 * paragraphs; richer grammar lands in later slices.
 */

/** A heading level, `#` (1) through `######` (6). */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * An inline formatting mark applied to a run of text.
 *
 * The emphasis marks (`bold`, `italic`, `strikethrough`, `highlight`, `underline`) **combine**:
 * a run may carry more than one of them, and the canonical serializer writes
 * the combination back out (`**bold *italic***`, `***both***`). `code` is the
 * exception — it is exclusive and wins over all of them, because a code span
 * is literal text.
 *
 * See `docs/adr/0018-emphasis-marks-strikethrough-and-highlight.md` and
 * `docs/adr/0020-combined-emphasis-marks.md`.
 */
export type InlineMark =
  | "bold"
  | "italic"
  | "code"
  | "strikethrough"
  | "highlight"
  | "underline";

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
 * The canonical nesting order of the inline marks, outermost first.
 *
 * `code` is exclusive — a code span is literal text, so it wins over every
 * emphasis mark and never nests with one. The emphasis marks nest in the
 * order bold, italic, strikethrough, highlight, underline, so the same logical
 * content always yields the same canonical bytes. See ADRs 0020 and 0021.
 */
const MARK_ORDER: readonly InlineMark[] = [
  "code",
  "bold",
  "italic",
  "strikethrough",
  "highlight",
  "underline",
];

/** The delimiter families of the inline grammar. */
type DelimiterFamily = "star" | "tilde" | "eq" | "plus";

/**
 * A node of the inline scan: literal text, an atomic span (a code span or a
 * wikilink), a delimiter run, or a marked run.
 */
interface InlineNode {
  kind: "text" | "code" | "link" | "delim" | "mark";
  /** Literal text, or the *remaining* characters of a delimiter run. */
  text: string;
  /** The parsed wikilink (link nodes). */
  link?: WikiLink;
  /** The delimiter family (delimiter nodes). */
  family?: DelimiterFamily;
  /** The remaining characters of the run (delimiter nodes). */
  length?: number;
  /** Whether the run may open a span (delimiter nodes). */
  canOpen?: boolean;
  /** Whether the run may close a span (delimiter nodes). */
  canClose?: boolean;
  legacyClose?: boolean;
  /** The mark a marked node applies. */
  mark?: InlineMark;
  /** The content of a marked node. */
  children?: InlineNode[];
  /** The previous sibling in the inline scan. */
  prev?: InlineNode;
  /** The next sibling in the inline scan. */
  next?: InlineNode;
}

/** The length of the run of `char` starting at `from`. */
function runLength(text: string, from: number, char: string): number {
  let length = 0;
  while (from + length < text.length && text[from + length] === char) length += 1;
  return length;
}

/** The offset of the code fence that closes a code span, or -1. */
function findCodeFence(text: string, from: number, fence: number): number {
  let index = from;
  while (index < text.length) {
    if (text[index] !== "`") {
      index += 1;
      continue;
    }
    const run = runLength(text, index, "`");
    if (run === fence) return index;
    index += run;
  }
  return -1;
}

/**
 * Whether a character may sit directly next to a delimiter run.
 *
 * Non-whitespace is needed at a delimiter boundary, apart from the legacy
 * trailing-space exception handled separately during the scan.
 */
function isInlineBoundary(char: string | undefined): boolean {
  return char !== undefined && !/\s/u.test(char);
}

/** CommonMark left- and right-flanking tests for a delimiter run. */
function delimiterFlanking(before: string | undefined, after: string | undefined): { open: boolean; close: boolean } {
  const whitespace = (char: string | undefined): boolean => char === undefined || /\s/u.test(char);
  const punctuation = (char: string | undefined): boolean => char !== undefined && /[\p{P}\p{S}]/u.test(char);
  return {
    open: !whitespace(after) && (!punctuation(after) || whitespace(before) || punctuation(before)),
    close: !whitespace(before) && (!punctuation(before) || whitespace(after) || punctuation(after)),
  };
}

/**
 * Split inline text into literal runs, atomic spans and delimiter runs.
 *
 * The scan is flat on purpose: a code span and a wikilink are atomic (their
 * content is never re-interpreted), and every other special run becomes a
 * delimiter node the matcher pairs up.
 */
function scanInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = [];
  let plain = "";
  let index = 0;

  const flush = (): void => {
    if (plain.length > 0) {
      nodes.push({ kind: "text", text: plain });
      plain = "";
    }
  };

  while (index < text.length) {
    const char = text[index];

    if (char === "\\" && index + 1 < text.length && /[\\*~=`+\s]/u.test(text[index + 1])) {
      plain += text[index + 1];
      index += 2;
      continue;
    }

    // A code span: literal text, never re-interpreted.
    if (char === "`") {
      const fence = runLength(text, index, "`");
      const close = findCodeFence(text, index + fence, fence);
      if (close !== -1 && close > index + fence) {
        flush();
        let content = text.slice(index + fence, close).replace(/\n/gu, " ");
        if (content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "") content = content.slice(1, -1);
        nodes.push({ kind: "code", text: content });
        index = close + fence;
        continue;
      }
      plain += char;
      index += 1;
      continue;
    }

    // A wikilink: atomic, so its inner text is never re-interpreted.
    if (char === "[" && text.startsWith("[[", index)) {
      const close = text.indexOf("]]", index + 2);
      const link = close === -1 ? null : parseWikiLink(text.slice(index + 2, close));
      if (link) {
        flush();
        nodes.push({ kind: "link", text: text.slice(index, close + 2), link });
        index = close + 2;
        continue;
      }
      plain += char;
      index += 1;
      continue;
    }

    // A delimiter run: `*` (bold/italic), `~~` (strikethrough), `==` (highlight), `++` (underline).
    if (char === "*" || char === "~" || char === "=" || char === "+") {
      const run = runLength(text, index, char);
      const family: DelimiterFamily =
        char === "*" ? "star" : char === "~" ? "tilde" : char === "=" ? "eq" : "plus";
      if (family === "star" || run >= 2) {
        flush();
        const flank = delimiterFlanking(index > 0 ? text[index - 1] : undefined, text[index + run]);
        nodes.push({
          kind: "delim",
          text: text.slice(index, index + run),
          family,
          length: run,
          canOpen: flank.open,
          canClose: flank.close,
          legacyClose: index > 0 && /\s/u.test(text[index - 1]) && (!isInlineBoundary(text[index + run]) || /[*~=+]/u.test(text[index + run]) || text[index - 2] === "\\"),
        });
        index += run;
        continue;
      }
      plain += char;
      index += 1;
      continue;
    }

    plain += char;
    index += 1;
  }
  flush();
  return nodes;
}

/** Link a flat node list into a doubly linked list. */
function linkInlineNodes(nodes: InlineNode[]): InlineNode[] {
  for (let index = 0; index < nodes.length; index += 1) {
    nodes[index].prev = index > 0 ? nodes[index - 1] : undefined;
    nodes[index].next = index < nodes.length - 1 ? nodes[index + 1] : undefined;
  }
  return nodes;
}

/**
 * How many characters of a run a match consumes.
 *
 * A run of `*` can open or close as bold (two characters) or as italic (one);
 * the rule follows CommonMark and lets a single run carry both, which is what
 * makes `***both***` a run with two marks. `~~`, `==` and `++` always use two.
 */
function delimiterUse(opener: InlineNode, closer: InlineNode): number {
  if (opener.family !== "star") return 2;
  return (opener.length ?? 0) >= 2 && (closer.length ?? 0) >= 2 ? 2 : 1;
}

/**
 * Pair the delimiter runs up and wrap the content between an opener and its
 * closer in the matching mark.
 *
 * The closer searches backwards for a compatible opener of the same family,
 * applying the rule of three to stars. Nested marks survive, including
 * `**bold *italic***`.
 */
function matchInlineDelimiters(nodes: InlineNode[]): void {
  const openers: InlineNode[] = [];
  let node: InlineNode | undefined = nodes[0];
  while (node) {
    const following: InlineNode | undefined = node.next;
    if (node.kind === "delim") {
      while ((node.canClose || node.legacyClose) && (node.length ?? 0) > 0) {
        // The nearest unmatched opener of the same family.
        const family = node.family;
        const opener = [...openers]
          .reverse()
          .find((candidate) => {
            if (candidate.family !== family) return false;
            if (family !== "star") return (candidate.length ?? 0) >= 2 && (node?.length ?? 0) >= 2;
            const a = candidate.length ?? 0;
            const b = node?.length ?? 0;
            if (b === 4 && a === 2 && node?.canOpen) return true;
            return !((candidate.canClose || node?.canOpen) && (a + b) % 3 === 0 && (a % 3 !== 0 || b % 3 !== 0));
          });
        const use = opener ? delimiterUse(opener, node) : 0;
        if (
          !opener ||
          use === 0 ||
          use > (opener.length ?? 0) ||
          use > (node.length ?? 0)
        ) {
          node.canClose = false;
          node.legacyClose = false;
          break;
        }
        matchInlineDelimiter(opener, node, use, openers);
      }
      if (node.canOpen && (node.length ?? 0) > 0) openers.push(node);
    }
    node = following;
  }
}

/** Wrap the content between an opener and a closer in the matching mark. */
function matchInlineDelimiter(
  opener: InlineNode,
  closer: InlineNode,
  use: number,
  openers: InlineNode[],
): void {
  // The content between the opener and the closer.
  const children: InlineNode[] = [];
  let cursor = opener.next;
  while (cursor && cursor !== closer) {
    children.push(cursor);
    cursor = cursor.next;
  }

  // The opener spends the characters on its right, the closer the ones on its
  // left; whatever is left over stays literal text beside the content.
  const openerLeft = (opener.length ?? 0) - use;
  opener.text = opener.text.slice(0, openerLeft);
  opener.length = openerLeft;
  closer.text = closer.text.slice(use);
  closer.length = (closer.length ?? 0) - use;

  // Delimiters inside the matched range are consumed as literal text.
  for (const child of children) {
    const at = openers.indexOf(child);
    if (at !== -1) openers.splice(at, 1);
  }

  const mark: InlineMark =
    opener.family === "star"
      ? use === 2
        ? "bold"
        : "italic"
      : opener.family === "tilde"
        ? "strikethrough"
        : opener.family === "eq" ? "highlight" : "underline";
  const marked: InlineNode = { kind: "mark", text: "", mark, children };

  // Unlink the children and splice the marked run in their place.
  for (const child of children) {
    child.prev = undefined;
    child.next = undefined;
  }
  marked.prev = opener;
  marked.next = closer;
  opener.next = marked;
  closer.prev = marked;

  // An opener that is used up can no longer close anything.
  if ((opener.length ?? 0) <= 0) {
    const at = openers.indexOf(opener);
    if (at !== -1) openers.splice(at, 1);
  }
}

/** Order a run's marks canonically. */
function orderMarks(marks: InlineMark[]): InlineMark[] {
  return MARK_ORDER.filter((mark) => marks.includes(mark));
}

/**
 * Merge a span into the previous one when both carry the same marks.
 *
 * Adjacent literal runs — and the delimiter runs that never found a partner —
 * are one run of text as far as the reader is concerned, so they stay a single
 * span.
 */
function pushInlineSpan(spans: MarkdownSpan[], span: MarkdownSpan): void {
  const previous = spans[spans.length - 1];
  if (
    previous &&
    !previous.link &&
    !span.link &&
    previous.marks.length === span.marks.length &&
    previous.marks.every((mark, index) => mark === span.marks[index])
  ) {
    previous.text += span.text;
    return;
  }
  spans.push(span);
}

/** Flatten the matched inline nodes into flat spans carrying every mark. */
function inlineNodesToSpans(
  nodes: InlineNode[],
  marks: InlineMark[] = [],
): MarkdownSpan[] {
  const spans: MarkdownSpan[] = [];
  for (const node of nodes) {
    if (node.kind === "mark") {
      spans.push(
        ...inlineNodesToSpans(node.children ?? [], [
          ...marks,
          node.mark as InlineMark,
        ]),
      );
      continue;
    }
    if (node.kind === "code") {
      pushInlineSpan(spans, {
        text: node.text,
        marks: orderMarks([...marks, "code"]),
      });
      continue;
    }
    if (node.kind === "link") {
      pushInlineSpan(spans, {
        text: node.text,
        marks: orderMarks(marks),
        link: node.link,
      });
      continue;
    }
    // Literal text, and any delimiter run that never found its partner.
    if (node.text.length > 0) {
      pushInlineSpan(spans, { text: node.text, marks: orderMarks(marks) });
    }
  }
  return spans;
}

/** The linked inline scan, in document order. */
function linkedInlineNodes(head: InlineNode | undefined): InlineNode[] {
  const nodes: InlineNode[] = [];
  let node = head;
  while (node) {
    nodes.push(node);
    node = node.next;
  }
  return nodes;
}

/**
 * Resolve a run of inline Markdown into formatted {@link MarkdownSpan spans}.
 *
 * Supports `**bold**`, `*italic*`, ``` `code` ```, `~~strikethrough~~`,
 * `==highlight==`, `++underline++`, and `[[wikilinks]]`. The emphasis marks **combine**: a
 * run may carry more than one of them, and `**bold *italic***` is a bold run
 * whose tail is also italic. A wikilink span keeps the literal `[[…]]` as
 * its `text` (so it serializes back unchanged) and carries the parsed
 * {@link WikiLink} in `link`. Always returns at least one span (possibly
 * empty) so callers can map directly to editor text nodes.
 */
export function parseInline(text: string): MarkdownSpan[] {
  const nodes = linkInlineNodes(scanInline(text));
  matchInlineDelimiters(nodes);
  const spans = inlineNodesToSpans(linkedInlineNodes(nodes[0]));
  if (spans.length === 0) spans.push({ text: "", marks: [] });
  return spans;
}

/** Wrap content in a mark's canonical delimiters. */
function wrapMark(mark: InlineMark, content: string, nested = false): string {
  if (mark !== "code") {
    content = content.replace(/^\s+/u, (spaces) => spaces.replace(/\s/gu, (space) => `\\${space}`));
    if (nested) content = content.replace(/(?<!\\)\s+$/u, (spaces) => spaces.replace(/\s/gu, (space) => `\\${space}`));
  }
  switch (mark) {
    case "bold":
      return `**${content}**`;
    case "italic":
      return `*${content}*`;
    case "strikethrough":
      return `~~${content}~~`;
    case "highlight":
      return `==${content}==`;
    case "underline":
      return `++${content}++`;
    case "code": {
      const longest = Math.max(0, ...(content.match(/`+/gu) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);
      const pad = content.startsWith("`") || content.endsWith("`") || (content.startsWith(" ") && content.endsWith(" ") && content.trim() !== "");
      return `${fence}${pad ? " " : ""}${content}${pad ? " " : ""}${fence}`;
    }
  }
}

/** A run of inline text with the marks that cover it. */
interface InlineItem {
  text: string;
  marks: InlineMark[];
  link?: WikiLink;
}

/** The marks that cover every item of a run. */
function commonInlineMarks(items: InlineItem[]): InlineMark[] {
  const candidates = items.filter((item) => !item.marks.includes("code"));
  if (candidates.length === 0) return [];
  let common = candidates[0].marks.filter((mark) => mark !== "code");
  for (const item of candidates.slice(1)) {
    common = common.filter((mark) => item.marks.includes(mark));
  }
  return orderMarks(common);
}

/**
 * Split a run of items into the maximal runs a single mark covers.
 *
 * A mark that covers only part of a run nests inside the marks that cover all
 * of it, so the run is cut where the coverage changes. The longest coverage
 * wins; ties go to the canonical mark order.
 */
function splitInlineRuns(items: InlineItem[]): InlineItem[][] {
  const runs: InlineItem[][] = [];
  let index = 0;
  while (index < items.length) {
    let length = 0;
    for (const mark of MARK_ORDER) {
      if (mark === "code" || !items[index].marks.includes(mark)) continue;
      let covered = 0;
      while (
        index + covered < items.length &&
        items[index + covered].marks.includes(mark)
      ) {
        covered += 1;
      }
      if (covered > length) length = covered;
    }
    if (length === 0) {
      runs.push([items[index]]);
      index += 1;
      continue;
    }
    runs.push(items.slice(index, index + length));
    index += length;
  }
  return runs;
}

/** Serialize one item, wrapping it in its own marks. */
function emitInlineItem(item: InlineItem, depth = 0, escape = true): string {
  if (item.marks.includes("code")) return wrapMark("code", item.text);
  const marks = orderMarks(item.marks);
  let out = item.link
    ? item.text
    : escape
      ? item.text.replace(/[\\*~=`+]/gu, "\\$&")
      : item.text;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    out = wrapMark(marks[index], out, depth + index > 0);
  }
  return out;
}

/** Whether two items carry exactly the same marks. */
function sameInlineMarks(left: InlineItem, right: InlineItem): boolean {
  return (
    left.marks.length === right.marks.length &&
    left.marks.every((mark, index) => mark === right.marks[index])
  );
}

/** Serialize a run of inline items, nesting the marks that cover all of it. */
function emitInline(items: InlineItem[], depth = 0, escape = true): string {
  if (items.length === 0) return "";
  if (items.length === 1) return emitInlineItem(items[0], depth, escape);
  // A code span is literal text: it never takes part in a nested run, so it
  // splits the run around it instead of being pulled into a mark.
  if (items.some((item) => item.marks.includes("code"))) {
    return items.map((item) => emitInlineItem(item, depth, escape)).join("");
  }
  const common = commonInlineMarks(items);
  if (common.length === 0) {
    const runs = splitInlineRuns(items);
    // A run that cannot be split further is written item by item.
    if (runs.length === 1 && runs[0].length === items.length) {
      return items.map((item) => emitInlineItem(item, depth, escape)).join("");
    }
    return runs.map((run) => emitInline(run, depth, escape)).join("");
  }
  const mark = common[0];
  const stripped = items.map((item) =>
    item.marks.includes("code")
      ? item
      : { ...item, marks: item.marks.filter((other) => other !== mark) },
  );
  return wrapMark(mark, emitInline(stripped, depth + 1, escape), depth > 0);
}

/**
 * Serialize inline spans back to canonical Markdown.
 *
 * The output is **deterministic**: the marks that cover a whole run wrap it
 * in the canonical nesting order (ADR 0020), and a mark that covers only part
 * of a run nests inside the ones that cover all of it. So
 * A read-back check verifies the text, marks and output stability before
 * choosing the documented fallback for ambiguous shapes.
 */
function emitInlineSpans(spans: MarkdownSpan[], escape = true): string {
  const items = spans.filter((span) => span.text.length > 0).map((span) => ({
    text: span.text,
    marks: orderMarks(span.marks),
    link: span.link,
  }));
  // At the top level, two adjacent runs that carry the same marks stay two
  // runs: a note that already reads `**one****two**` keeps its bytes. Inside a
  // mark the runs are merged, so the nested bytes stay unambiguous.
  if (
    items.length > 1 &&
    spans.every((span) => !span.link) &&
    items.every((item) => sameInlineMarks(item, items[0])) &&
    items.every((item) => item.text === item.text.trim())
  ) {
    return items.map((item) => emitInlineItem(item, 0, escape)).join("");
  }
  return emitInline(items, 0, escape);
}

/** Compare per-character marks so node and wikilink boundaries do not matter. */
function inlineSignature(spans: MarkdownSpan[]): string {
  return JSON.stringify(spans.flatMap((span) => {
    const marks = span.marks.includes("code") ? ["code"] : orderMarks(span.marks);
    return Array.from(span.text, (char) => [char, marks]);
  }));
}

export function serializeInline(spans: MarkdownSpan[]): string {
  // Adjacent editor nodes are not necessarily distinct Markdown delimiters.
  const merged: MarkdownSpan[] = [];
  for (const span of spans) pushInlineSpan(merged, { ...span, marks: orderMarks(span.marks) });
  // The highest-precedence mark per segment, then the bare text: the two
  // documented fallbacks for the shapes Markdown cannot express.
  const reduced = spans.map((span) => ({ ...span, marks: orderMarks(span.marks).slice(0, 1) }));
  const bare = spans.map((span) => ({ ...span, marks: [] }));

  // The plain form comes first, so a note that already reads the way the
  // grammar reads it keeps its exact bytes; the escaped form is the fallback
  // for the text that would otherwise be read back as a delimiter.
  for (const shape of [spans, merged, reduced, bare]) {
    for (const escape of [false, true]) {
      const candidate = emitInlineSpans(shape, escape);
      const parsed = parseInline(candidate);
      if (inlineSignature(parsed) !== inlineSignature(shape)) continue;
      if (emitInlineSpans(parsed, escape) !== candidate) continue;
      return candidate;
    }
  }
  return emitInlineSpans(bare, true);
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
