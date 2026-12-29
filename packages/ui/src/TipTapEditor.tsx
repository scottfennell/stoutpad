/**
 * TipTap implementation of the {@link EditorComponent} seam.
 *
 * A thin React shell over TipTap/ProseMirror: it loads the note's canonical
 * Markdown (via {@link markdownToTipTapDoc}), renders it with live WYSIWYG
 * formatting and checkbox task lists, and reports edits back as Markdown (via
 * {@link tipTapDocToMarkdown}). All Markdown ↔ document conversion lives in the
 * pure `./editor` bridge; this file only owns the editor lifecycle. The seam keeps
 * TipTap swappable, so `@stout/core` never learns about ProseMirror or the DOM.
 *
 * On top of that it renders **wikilinks**: a ProseMirror decoration underlines
 * `[[links]]` (dashed + red when broken), clicking a resolved link navigates, and
 * typing `[[` opens a title autocomplete. The link semantics come from the
 * injected {@link WikiLinkContext}; the editor only renders and dispatches them.
 */

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type ReactElement,
} from "react";
import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import { common, createLowlight } from "lowlight";
import { mermaidGrammar } from "lowlight-mermaid";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import TaskItem from "@tiptap/extension-task-item";
import TaskList from "@tiptap/extension-task-list";
import {
  filterTitles,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  wikiLinkQuery,
  type EditorProps,
} from "./editor.js";
import { MermaidCodeBlock } from "./CodeBlockLowlightMermaid.js";
import { renderMermaidPreviews } from "./mermaid-preview.js";
import {
  WikiLinkDecoration,
  refreshWikiLinkDecorations,
} from "./wikilink-decoration.js";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { ImageControls } from "./image-controls.js";
import { FormatToolbar, formatCommands, type FormatCommandId } from "./format-toolbar.js";
import { Highlight, Strikethrough } from "./emphasis-marks.js";
import { tableExtensions } from "./table-extensions.js";

const lowlight = createLowlight(common);
lowlight.register({ mermaid: mermaidGrammar });
lowlight.registerAlias({ mermaid: ["mmd", "mindmap"] });

const BASE_EXTENSIONS = [
  StarterKit.configure({ codeBlock: false }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Image,
  // The emphasis marks issue #21 asked for beyond bold and italic (ADR 0018).
  Strikethrough,
  Highlight,
  MermaidCodeBlock.configure({
    lowlight,
  }),
];

/** Inject the wikilink styles once, the first time an editor mounts. */
const WIKILINK_STYLE_ID = "stout-wikilink-style";
function ensureWikiLinkStyles(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(WIKILINK_STYLE_ID)) return;
  const style = document.createElement("style");
  style.id = WIKILINK_STYLE_ID;
  // Technical Umber (DESIGN.md / ADR 0009): resolved links take the tertiary
  // "interactive accent" blue; broken links take the error red. Hardcoded (not
  // CSS vars) so the styles stand alone even if the theme sheet is absent.
  style.textContent = [
    ".wikilink{color:#a6caff;cursor:pointer;border-bottom:1px solid rgba(166,202,255,.45)}",
    ".wikilink-broken{color:#ffb4ab;border-bottom:1px dashed #ffb4ab}",
  ].join("");
  document.head.appendChild(style);
}

/** Live `[[` autocomplete state: the suggestions and where to insert the pick. */
interface SuggestState {
  /** Ranked title suggestions for the current query. */
  items: string[];
  /** Doc position of the opening `[[`, where the inserted link replaces from. */
  from: number;
  /** Viewport coordinates to anchor the popup near the caret. */
  coords: { left: number; top: number };
}

/** Compute the autocomplete state for the caret, or `null` when not in a `[[`. */
function computeSuggestState(editor: Editor, titles: string[]): SuggestState | null {
  const { selection } = editor.state;
  if (!selection.empty) return null;
  const { $from } = selection;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\n", "\ufffc");
  const query = wikiLinkQuery(textBefore);
  if (query === null) return null;
  const items = filterTitles(titles, query);
  if (items.length === 0) return null;
  const from = $from.start() + textBefore.lastIndexOf("[[");
  let coords = { left: 0, top: 0 };
  try {
    const c = editor.view.coordsAtPos(selection.from);
    coords = { left: c.left, top: c.bottom };
  } catch {
    // Detached view (e.g. jsdom has no layout): anchor at the origin.
  }
  return { items, from, coords };
}

/**
 * The `[[` autocomplete popup. Presentational and pure (no editor coupling) so it
 * can be unit-tested directly: it renders the ranked titles as a listbox and
 * calls {@link onPick} when one is chosen.
 */
export function WikiLinkSuggestions({
  items,
  activeIndex,
  onPick,
  coords,
}: {
  items: string[];
  activeIndex: number;
  onPick: (title: string) => void;
  coords?: { left: number; top: number };
}): ReactElement {
  return (
    <ul
      role="listbox"
      aria-label="Link suggestions"
      data-testid="wikilink-suggestions"
      style={{
        position: "fixed",
        left: coords?.left ?? 0,
        top: coords?.top ?? 0,
        margin: 0,
        padding: "0.25rem 0",
        listStyle: "none",
        background: "#1d2021",
        border: "1px solid #50453b",
        borderRadius: "0.25rem",
        color: "#e1e3e4",
        zIndex: 50,
        minWidth: "10rem",
      }}
    >
      {items.map((title, index) => (
        <li key={title} role="option" aria-selected={index === activeIndex}>
          <button
            type="button"
            // Use mousedown so the pick fires before the editor loses focus.
            onMouseDown={(event) => {
              event.preventDefault();
              onPick(title);
            }}
            style={{
              appearance: "none",
              background: index === activeIndex ? "#282a2b" : "transparent",
              border: "none",
              color: "inherit",
              cursor: "pointer",
              display: "block",
              font: "inherit",
              padding: "0.2rem 0.6rem",
              textAlign: "left",
              width: "100%",
            }}
          >
            {title}
          </button>
        </li>
      ))}
    </ul>
  );
}

export function TipTapEditor({
  markdown,
  onChange,
  editable = true,
  wikiLinks,
  onEditorReady,
}: EditorProps): ReactElement {
  useEffect(ensureWikiLinkStyles, []);

  // Live mirrors of the wikilink context for the editor's fixed callbacks.
  const resolveRef = useRef<(target: string) => string | null>(() => null);
  resolveRef.current = wikiLinks?.resolve ?? (() => null);
  const titlesRef = useRef<string[]>([]);
  titlesRef.current = wikiLinks?.titles ?? [];

  const [tableNotice, setTableNotice] = useState("");
  const formatControlsRef = useRef<HTMLDivElement>(null);
  const tableControlsRef = useRef<HTMLDivElement>(null);
  const imageControlsRef = useRef<HTMLDivElement>(null);
  const [suggest, setSuggest] = useState<SuggestState | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const suggestRef = useRef<SuggestState | null>(null);
  suggestRef.current = suggest;
  const activeIndexRef = useRef(0);
  activeIndexRef.current = activeIndex;
  const pickRef = useRef<(title: string) => void>(() => undefined);
  const renderPreviews = useCallback((nextEditor: Editor | null) => {
    if (!nextEditor) return;
    void renderMermaidPreviews(nextEditor.view.dom);
  }, []);

  const refreshSuggest = useCallback((editor: Editor) => {
    const next = computeSuggestState(editor, titlesRef.current);
    setSuggest(next);
    setActiveIndex(0);
  }, []);

  // ProseMirror-level key handling for the open popup (idiomatic + non-fighting).
  const handleKeyDown = useCallback((_view: unknown, event: KeyboardEvent): boolean => {
    if (event.altKey && event.key === "F10") {
      const control = formatControlsRef.current?.querySelector("button") ?? tableControlsRef.current?.querySelector("button") ?? imageControlsRef.current?.querySelector("input");
      if (control) {
        control.focus();
        return true;
      }
    }
    const state = suggestRef.current;
    if (state === null) return false;
    switch (event.key) {
      case "Escape":
        setSuggest(null);
        return true;
      case "ArrowDown":
        setActiveIndex((i) => (i + 1) % state.items.length);
        return true;
      case "ArrowUp":
        setActiveIndex((i) => (i - 1 + state.items.length) % state.items.length);
        return true;
      case "Enter":
        pickRef.current(state.items[activeIndexRef.current] ?? state.items[0]);
        return true;
      default:
        return false;
    }
  }, []);

  const extensions = useMemo(
    () => [
      ...BASE_EXTENSIONS,
      ...tableExtensions(() => setTableNotice(
        "This edit was not applied. Table cells support one paragraph with bold, italic, or code, one format at a time. Merged cells and rich blocks cannot be saved.",
      )),
      WikiLinkDecoration.configure({ getResolve: () => resolveRef.current }),
    ],
    [],
  );

  const editor = useEditor({
    editable,
    extensions,
    content: markdownToTipTapDoc(markdown),
    editorProps: { handleKeyDown },
    onUpdate: ({ editor }) => {
      onChange?.(tipTapDocToMarkdown(editor.getJSON()));
      refreshSuggest(editor);
      renderPreviews(editor);
    },
    onCreate: ({ editor }) => renderPreviews(editor),
    onSelectionUpdate: ({ editor }) => refreshSuggest(editor),
  });

  const inTable = useEditorState({
    editor,
    selector: ({ editor }) => editor?.isActive("table") ?? false,
  });

  const imageState = useEditorState({
    editor,
    selector: ({ editor }) => {
      const selection = editor?.state.selection;
      return selection instanceof NodeSelection && selection.node.type.name === "image"
        ? { pos: selection.from, alt: String(selection.node.attrs.alt ?? "") }
        : null;
    },
  });

  const formatState = useEditorState({
    editor,
    selector: ({ editor }) => {
      if (!editor) return null;
      const selection = editor.state.selection;
      const heading = editor.isActive("heading") ? editor.getAttributes("heading").level as 1 | 2 | 3 | 4 | 5 | 6 : null;
      return { from: selection.from, to: selection.to, textSelection: selection instanceof TextSelection,
        bold: editor.isActive("bold"), italic: editor.isActive("italic"),
        strikethrough: editor.isActive("strikethrough"), highlight: editor.isActive("highlight"),
        heading };
    },
  });

  useEffect(() => {
    if (!editor || !onEditorReady) return;
    onEditorReady(editor);
    return () => onEditorReady(null);
  }, [editor, onEditorReady]);

  // Inside a table the table's own contextual controls apply (ADR 0014): a cell
  // holds one paragraph, so the block-type commands do not belong there.
  const showFormat = !!(editable && editor && !inTable && formatState?.textSelection && formatState.from !== formatState.to);
  let formatPosition = { left: 0, top: 0 };
  if (showFormat && editor && formatState) {
    try {
      const coords = editor.view.coordsAtPos(formatState.from);
      formatPosition = { left: Math.max(0, Math.min(coords.left, window.innerWidth - 460)), top: coords.top };
    } catch {
      // Detached view or a layout-free environment.
    }
  }
  const runFormat = (id: FormatCommandId): void => {
    if (!editor) return;
    const saved = editor.state.selection;
    switch (id) {
      // The emphasis marks are mutually exclusive (ADR 0018): applying one
      // clears the others on the selection, so a format is never silently
      // dropped on save. The last mark the reader asked for wins.
      case "bold":
        editor.chain().focus().unsetMark("strikethrough").unsetMark("highlight").toggleBold().run();
        break;
      case "italic":
        editor.chain().focus().unsetMark("strikethrough").unsetMark("highlight").toggleItalic().run();
        break;
      case "strikethrough":
        editor.chain().focus().unsetMark("bold").unsetMark("italic").unsetMark("highlight")
          .toggleMark("strikethrough").run();
        break;
      case "highlight":
        editor.chain().focus().unsetMark("bold").unsetMark("italic").unsetMark("strikethrough")
          .toggleMark("highlight").run();
        break;
      case "heading1": editor.chain().focus().toggleHeading({ level: 1 }).run(); break;
      case "heading2": editor.chain().focus().toggleHeading({ level: 2 }).run(); break;
      case "heading3": editor.chain().focus().toggleHeading({ level: 3 }).run(); break;
      case "paragraph": editor.chain().focus().setParagraph().run(); break;
    }
    if (!editor.state.selection.eq(saved)) editor.commands.setTextSelection({ from: saved.from, to: saved.to });
  };

  // Insert the chosen title as a `[[link]]`, replacing the in-progress `[[query`.
  useEffect(() => {
    pickRef.current = (title: string): void => {
      const state = suggestRef.current;
      if (!editor || state === null) return;
      const to = editor.state.selection.from;
      editor
        .chain()
        .focus()
        .insertContentAt({ from: state.from, to }, `[[${title}]]`)
        .run();
      setSuggest(null);
    };
  }, [editor]);

  // Swap in the newly selected note when the markdown prop changes, without
  // re-emitting an update for content we just loaded.
  useEffect(() => {
    if (!editor) return;
    if (tipTapDocToMarkdown(editor.getJSON()).trim() === markdown.trim()) return;
    editor.commands.setContent(markdownToTipTapDoc(markdown), { emitUpdate: false });
    setSuggest(null);
    renderPreviews(editor);
  }, [editor, markdown]);

  useEffect(() => {
    editor?.setEditable(editable);
  }, [editor, editable]);

  useEffect(() => {
    renderPreviews(editor);
  }, [editor, renderPreviews]);

  // Re-evaluate broken/resolved state when the resolver changes (e.g. tree load).
  useEffect(() => {
    if (editor) refreshWikiLinkDecorations(editor);
  }, [editor, wikiLinks]);

  // Navigate when a resolved wikilink is clicked (broken links carry no path).
  const handleClick = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      const el = (event.target as HTMLElement | null)?.closest?.(
        "[data-wikilink-target]",
      ) as HTMLElement | null;
      if (!el) return;
      const path = el.getAttribute("data-wikilink-path");
      if (path === null) return;
      event.preventDefault();
      wikiLinks?.onNavigate?.(path, el.getAttribute("data-wikilink-target") ?? "");
    },
    [wikiLinks],
  );

  return (
    <div
      data-testid="note-editor"
      className="note-editor"
      onClick={handleClick}
    >
      {editable && editor && (
        <>
          {!inTable && (
            <button type="button" className="btn table-insert"
              onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>
              Insert table
            </button>
          )}
          {inTable && (
            <div className="table-controls" role="group" aria-label="Table controls" ref={tableControlsRef}>
              <button type="button" className="btn" onClick={() => editor.chain().focus().addRowAfter().run()}>Add row</button>
              <button type="button" className="btn" onClick={() => editor.chain().focus().addColumnAfter().run()}>Add column</button>
              <button type="button" className="btn" onClick={() => editor.chain().focus().deleteRow().run()}>Delete row</button>
              <button type="button" className="btn" onClick={() => editor.chain().focus().deleteColumn().run()}>Delete column</button>
              <button type="button" className="btn" onClick={() => editor.chain().focus().toggleHeaderRow().run()}>Toggle header row</button>
              <span className="table-controls__hint">Alt+F10: formatting when text is selected; otherwise table controls</span>
            </div>
          )}
        </>
      )}
      {editable && editor && imageState && <div ref={imageControlsRef}>
        <ImageControls alt={imageState.alt} onAltChange={(alt) => {
          editor.commands.command(({ tr, dispatch }) => {
            const node = tr.doc.nodeAt(imageState.pos);
            if (!node || node.type.name !== "image") return false;
            tr.setNodeMarkup(imageState.pos, undefined, { ...node.attrs, alt });
            tr.setSelection(NodeSelection.create(tr.doc, imageState.pos));
            dispatch?.(tr);
            return true;
          });
        }} onDelete={() => editor.chain().focus().deleteSelection().run()} />
      </div>}
      {tableNotice && <p role="status" className="table-notice">{tableNotice}</p>}
      {showFormat && formatState && <div ref={formatControlsRef}><FormatToolbar commands={formatCommands(formatState)} onCommand={runFormat} position={formatPosition} /></div>}
      <EditorContent editor={editor} />
      {suggest !== null && (
        <WikiLinkSuggestions
          items={suggest.items}
          activeIndex={activeIndex}
          coords={suggest.coords}
          onPick={(title) => pickRef.current(title)}
        />
      )}
    </div>
  );
}
