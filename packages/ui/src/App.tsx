import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  type TouchEvent,
  type UIEvent,
  type WheelEvent,
} from "react";
import {
  buildTitleIndex,
  dateKey,
  DEFAULT_DEBOUNCE_MS,
  deriveTitle,
  HEALTH_PATH,
  humanDateLabel,
  JOURNAL_FOLDER,
  journalMarkedDays,
  journalMonthStart,
  journalNoteContent,
  journalNotePath,
  LINKS_PATH,
  NOTE_PATH,
  NoteSync,
  moveSiblingOrder,
  parseInline,
  parseJournalDateKey,
  parseMarkdown,
  resolveTitle,
  serializeMarkdown,
  slugifyNoteName,
  TREE_PATH,
  type ConflictNotification,
  type Frontmatter,
  type HealthStatus,
  type LinkGraph,
  type LinkGraphResponse,
  type NoteContentResponse,
  type NoteNode,
  type NoteTreeResponse,
  type SearchResponse,
  type SearchResult,
} from "@stout/core";
import { TipTapEditor } from "./TipTapEditor.js";
import { createHttpWipEngine } from "./sync-client.js";
import { ConflictToasts, useConflictNotifications } from "./conflict-toast.js";
import { postAttachment } from "./attachment-client.js";
import { getSearch } from "./search-client.js";
import { postNoteCreate, postNoteMove, postNoteOrder, postNoteRename } from "./mutation-client.js";
import { JournalCalendar } from "./journal-calendar.js";
import type { EditorComponent, WikiLinkContext } from "./editor.js";
import {
  AttachIcon,
  BrandIcon,
  CalendarIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  ContextIcon,
  DetailsIcon,
  FolderIcon,
  HomeIcon,
  LinksIcon,
  MetadataIcon,
  MoveIcon,
  NavigationIcon,
  NoteIcon,
  OutlineIcon,
  PlusIcon,
  RenameIcon,
  SearchIcon,
  SystemIcon,
  TagIcon,
  WideIcon,
} from "./icons.js";

type Fetched =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; health: HealthStatus };

export function useHealth(fetchImpl: typeof fetch = fetch): Fetched {
  const [result, setResult] = useState<Fetched>({ state: "loading" });

  useEffect(() => {
    let active = true;
    fetchImpl(HEALTH_PATH)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HealthStatus>;
      })
      .then((health) => {
        if (active) setResult({ state: "ready", health });
      })
      .catch((err: unknown) => {
        if (active)
          setResult({
            state: "error",
            message: err instanceof Error ? err.message : String(err),
          });
      });
    return () => {
      active = false;
    };
  }, [fetchImpl]);

  return result;
}

type TreeFetched =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; tree: NoteTreeResponse };

/**
 * Fetch the unified note tree. `reloadToken` is an opaque value the caller bumps
 * to force a refetch after a mutation (create / rename / move) reshapes the tree.
 */
export function useTree(
  fetchImpl: typeof fetch = fetch,
  reloadToken: number = 0,
): TreeFetched {
  const [result, setResult] = useState<TreeFetched>({ state: "loading" });

  useEffect(() => {
    let active = true;
    fetchImpl(TREE_PATH)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<NoteTreeResponse>;
      })
      .then((tree) => {
        if (active) setResult({ state: "ready", tree });
      })
      .catch((err: unknown) => {
        if (active)
          setResult({
            state: "error",
            message: err instanceof Error ? err.message : String(err),
          });
      });
    return () => {
      active = false;
    };
  }, [fetchImpl, reloadToken]);

  return result;
}

type NoteFetched =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; note: NoteContentResponse };

/**
 * Fetch a note's content by identity. `path` is the note's tree `path` (the root
 * note is `""`); `null` means "nothing selected" and yields the idle state.
 */
export function useNote(
  path: string | null,
  fetchImpl: typeof fetch = fetch,
): NoteFetched {
  const [result, setResult] = useState<NoteFetched>(
    path === null ? { state: "idle" } : { state: "loading" },
  );

  useEffect(() => {
    if (path === null) {
      setResult({ state: "idle" });
      return;
    }
    let active = true;
    setResult({ state: "loading" });
    fetchImpl(`${NOTE_PATH}?path=${encodeURIComponent(path)}`)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<NoteContentResponse>;
      })
      .then((note) => {
        if (active) setResult({ state: "ready", note });
      })
      .catch((err: unknown) => {
        if (active)
          setResult({
            state: "error",
            message: err instanceof Error ? err.message : String(err),
          });
      });
    return () => {
      active = false;
    };
  }, [path, fetchImpl]);

  return result;
}

/** The empty link graph: the inert default before `/api/links` answers. */
const EMPTY_LINK_GRAPH: LinkGraph = { edges: [], broken: [] };

/**
 * Fetch the whole-repo {@link LinkGraph} (`GET /api/links`) for the utilities
 * panel's backlinks / outbound-links view. Degrades **gracefully**: a missing or
 * failing endpoint resolves to the empty graph rather than surfacing an error, so
 * the contextual panel simply shows no links instead of breaking the workspace.
 * Refetched when `reloadToken` bumps (a mutation reshapes the graph).
 */
export function useLinks(
  fetchImpl: typeof fetch = fetch,
  reloadToken: number = 0,
): LinkGraph {
  const [graph, setGraph] = useState<LinkGraph>(EMPTY_LINK_GRAPH);

  useEffect(() => {
    let active = true;
    fetchImpl(LINKS_PATH)
      .then((res) =>
        res.ok ? (res.json() as Promise<LinkGraphResponse>) : EMPTY_LINK_GRAPH,
      )
      .then((g) => {
        if (active) setGraph(g);
      })
      .catch(() => {
        if (active) setGraph(EMPTY_LINK_GRAPH);
      });
    return () => {
      active = false;
    };
  }, [fetchImpl, reloadToken]);

  return graph;
}

/**
 * Search debounce (ms): how long the box must be idle before a query is sent.
 * Shorter than the autosave debounce — search should feel responsive — but long
 * enough to coalesce a burst of keystrokes into a single request.
 */
const SEARCH_DEBOUNCE_MS = 150;

type SearchFetched =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; response: SearchResponse };

/**
 * Debounced note search. An empty/whitespace query is inert — it never hits the
 * network and resolves to the idle state — so the index is only queried once the
 * user has actually typed something and paused. Each keystroke restarts the
 * debounce; a superseded or unmounted query is ignored. Ranking (semantic with
 * an automatic keyword fallback) lives server-side; this only sends the query.
 */
export function useSearch(
  query: string,
  options: { debounceMs?: number; fetchImpl?: typeof fetch } = {},
): SearchFetched {
  const { debounceMs = SEARCH_DEBOUNCE_MS, fetchImpl } = options;
  const [result, setResult] = useState<SearchFetched>({ state: "idle" });

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed === "") {
      setResult({ state: "idle" });
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      setResult({ state: "loading" });
      getSearch({ query: trimmed }, fetchImpl ?? fetch)
        .then((response) => {
          if (active) setResult({ state: "ready", response });
        })
        .catch((err: unknown) => {
          if (active)
            setResult({
              state: "error",
              message: err instanceof Error ? err.message : String(err),
            });
        });
    }, debounceMs);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, debounceMs, fetchImpl]);

  return result;
}

/**
 * Wire the editor to the autosave + wip-squash {@link NoteSync} state machine.
 *
 * Returns the editor's `onChange` handler. Each change buffers the edit and
 * (re)starts a real debounce timer; when it fires, the edit is flushed to the
 * note's `wip/<note>` branch (`POST /api/note/sync`). The session is squash-
 * merged into `main` when focus leaves — the tab blurs, the page is hidden or
 * unloaded, or the note is switched/unmounted — yielding one commit per editing
 * session. Crash-safe: edits live as wip commits before any squash. When
 * `notePath` is `null` (nothing loaded) the handler is inert.
 */
export function useNoteSync(
  notePath: string | null,
  initialMarkdown: string,
  options: { debounceMs?: number; fetchImpl?: typeof fetch } = {},
): (markdown: string) => void {
  const { debounceMs = DEFAULT_DEBOUNCE_MS, fetchImpl } = options;
  const engine = useMemo(() => createHttpWipEngine(fetchImpl ?? fetch), [fetchImpl]);
  const syncRef = useRef<NoteSync | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  }, []);

  // One session per loaded note. Ending it (here, and on the session-end events)
  // flushes any buffered edit and squashes the wip branch into `main`; the core
  // machine makes a redundant end a no-op, so overlapping triggers are safe.
  useEffect(() => {
    if (notePath === null) {
      syncRef.current = null;
      return;
    }
    const sync = new NoteSync(engine, notePath, { debounceMs, initialMarkdown });
    syncRef.current = sync;

    const endSession = (): void => {
      clearTimer();
      void sync.onFocusLeave().catch(() => undefined);
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") endSession();
    };
    window.addEventListener("blur", endSession);
    window.addEventListener("pagehide", endSession);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      window.removeEventListener("blur", endSession);
      window.removeEventListener("pagehide", endSession);
      document.removeEventListener("visibilitychange", onVisibility);
      // Switching notes or unmounting ends (and squashes) the current session.
      endSession();
      syncRef.current = null;
    };
  }, [engine, notePath, initialMarkdown, debounceMs, clearTimer]);

  return useCallback(
    (markdown: string) => {
      const sync = syncRef.current;
      if (sync === null) return;
      sync.onEdit(markdown);
      clearTimer();
      timer.current = setTimeout(() => {
        timer.current = null;
        void sync.flush().catch(() => undefined);
      }, debounceMs);
    },
    [debounceMs, clearTimer],
  );
}

/** A note-tree mutation requested from a node's affordances. */
type TreeMutation = "create" | "rename" | "move";

/**
 * A mutation awaiting a name/target from the in-app prompt dialog. We can't use
 * `window.prompt()` — it's unsupported in the Electron renderer (and blocks the
 * event loop in the browser) — so opening a mutation stashes this and renders a
 * small modal that collects the value before the mutation is posted.
 */
interface PendingMutation {
  kind: TreeMutation;
  node: NoteNode;
  /** The dialog's label / question. */
  label: string;
  /** The textbox's initial value (e.g. the current title, for a rename). */
  initial: string;
  /** The confirm button's label (Create / Rename / Move). */
  submitLabel: string;
  /** Whether an empty value is a valid submission (true only for "move to root"). */
  allowEmpty: boolean;
}

/**
 * The in-app prompt modal that replaces `window.prompt()`. Collects a single
 * line of text (a note name, or a move target) and confirms or cancels. Focuses
 * and selects the field on open; Enter submits, Escape cancels.
 */
function PromptDialog({
  pending,
  onSubmit,
  onCancel,
}: {
  pending: PendingMutation;
  onSubmit: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(pending.initial);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (el) {
      el.focus();
      el.select();
    }
  }, []);

  const canSubmit = pending.allowEmpty || value.trim() !== "";

  return (
    <div
      className="dialog-backdrop"
      role="presentation"
      onClick={onCancel}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(0,0,0,0.4)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000,
      }}
    >
      <form
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-label={pending.label}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (canSubmit) onSubmit(value);
        }}
        style={{
          background: "var(--surface, #fff)",
          padding: "var(--panel-padding, 16px)",
          borderRadius: "var(--radius, 8px)",
          minWidth: "min(90vw, 360px)",
          display: "flex",
          flexDirection: "column",
          gap: "12px",
        }}
      >
        <label className="dialog__label">
          {pending.label}
          <input
            ref={inputRef}
            type="text"
            className="dialog__input"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") onCancel();
            }}
            style={{ width: "100%", marginTop: "6px" }}
          />
        </label>
        <div
          className="dialog__actions"
          style={{ display: "flex", gap: "8px", justifyContent: "flex-end" }}
        >
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="btn btn--primary" disabled={!canSubmit}>
            {pending.submitLabel}
          </button>
        </div>
      </form>
    </div>
  );
}

const collapsedTreeKey = "stout:collapsed-tree-nodes";

function readCollapsedTree(): Set<string> {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(collapsedTreeKey) ?? "[]");
    return new Set(Array.isArray(stored) ? stored.filter((path): path is string => typeof path === "string") : []);
  } catch {
    return new Set();
  }
}

function isAncestor(path: string, selected: string | null): boolean {
  return selected !== null && selected !== path && (path === "" || selected.startsWith(`${path}/`));
}

/**
 * The drag-and-drop / keyboard state and callbacks that let a note be
 * reordered among its siblings. Owned by {@link NavPanel} and shared by
 * every tree row, so a drag started on one row can drop onto another.
 */
interface TreeOrderProps {
  /** The note currently being dragged, or `null`. */
  dragging: NoteNode | null;
  /** The hovered drop position, or `null` when not over a reorderable row. */
  dropHint: { path: string; position: "before" | "after" } | null;
  /** Record that a drag of `node` started (the root note never drags). */
  onDragStart: (node: NoteNode) => void;
  /** Clear the drag and the drop hint (the drag ended or was cancelled). */
  onDragEnd: () => void;
  /**
   * Update the drop hint for the row under the pointer. Accepts the drop
   * only on a sibling of the dragged note, so reordering stays within one
   * parent (cross-parent moves stay the explicit "move" affordance).
   */
  onDragOverRow: (node: NoteNode, event: DragEvent<HTMLElement>) => void;
  /** Commit the reorder at the current hint. */
  onDropRow: () => void;
  /** Move the focused note up/down among its siblings (keyboard equivalent). */
  onKeyboardMove: (node: NoteNode, event: KeyboardEvent<HTMLElement>) => void;
}

/** Parent identity of a note path (the segment before the last `/`; `""` for a top-level note). */
function parentOfPath(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash === -1 ? "" : path.slice(0, slash);
}

/** Depth-first lookup of a tree node by identity (finds a group's siblings). */
function findTreeNode(node: NoteNode, path: string): NoteNode | null {
  if (node.path === path) return node;
  for (const child of node.children) {
    const found = findTreeNode(child, path);
    if (found !== null) return found;
  }
  return null;
}

function NoteTreeItem({
  node,
  selectedPath,
  onSelect,
  onMutate,
  collapsed,
  onToggle,
  order,
}: {
  node: NoteNode;
  selectedPath: string | null;
  onSelect: (path: string) => void;
  onMutate: (kind: TreeMutation, node: NoteNode) => void;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  order: TreeOrderProps;
}) {
  const isSelected = selectedPath === node.path;
  const isRoot = node.path === "";
  const NodeGlyph = isRoot ? HomeIcon : node.kind === "parent" ? FolderIcon : NoteIcon;
  const hasChildren = node.kind === "parent" && node.children.length > 0;
  const containsSelection = isAncestor(node.path, selectedPath);
  const isCollapsed = collapsed.has(node.path) && !containsSelection;
  return (
    <li>
      <span
        className="tree__row"
        data-selected={isSelected}
        data-dragging={order.dragging?.path === node.path || undefined}
        data-drop-before={
          order.dropHint?.path === node.path && order.dropHint.position === "before"
            ? true
            : undefined
        }
        data-drop-after={
          order.dropHint?.path === node.path && order.dropHint.position === "after"
            ? true
            : undefined
        }
        draggable={!isRoot}
        onDragStart={(event) => {
          if (isRoot) return;
          // Firefox only initiates a drag that carries data.
          event.dataTransfer.setData("text/plain", node.path);
          event.dataTransfer.effectAllowed = "move";
          order.onDragStart(node);
        }}
        onDragEnd={order.onDragEnd}
        onDragOver={(event) => order.onDragOverRow(node, event)}
        onDrop={(event) => {
          event.preventDefault();
          order.onDropRow();
        }}
      >
        {hasChildren && (
          <button
            type="button"
            className="tree__disclosure"
            aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${node.title}`}
            aria-expanded={!isCollapsed}
            aria-disabled={containsSelection || undefined}
            title={containsSelection ? "Contains the open note" : undefined}
            onClick={(event) => {
              event.stopPropagation();
              if (!containsSelection) onToggle(node.path);
            }}
          >
            {isCollapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
          </button>
        )}
        <span className="tree__node-icon" aria-hidden="true">
          <NodeGlyph size={14} />
        </span>
        <button
          type="button"
          className="tree__button"
          data-testid="note-title"
          aria-current={isSelected ? "true" : undefined}
          aria-keyshortcuts={!isRoot ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
          title={!isRoot ? "Drag to reorder — Alt+↑/↓ moves this note" : undefined}
          onClick={() => onSelect(node.path)}
          onKeyDown={(event) => order.onKeyboardMove(node, event)}
        >
          {node.title}
        </button>
        <span className="tree__actions">
          <button
            type="button"
            className="tree__action"
            aria-label={`New note under ${node.title}`}
            title="New child note"
            onClick={() => onMutate("create", node)}
          >
            <PlusIcon size={13} />
          </button>
          {!isRoot && (
            <>
              <button
                type="button"
                className="tree__action"
                aria-label={`Rename ${node.title}`}
                title="Rename note"
                onClick={() => onMutate("rename", node)}
              >
                <RenameIcon size={13} />
              </button>
              <button
                type="button"
                className="tree__action"
                aria-label={`Move ${node.title}`}
                title="Move note"
                onClick={() => onMutate("move", node)}
              >
                <MoveIcon size={13} />
              </button>
            </>
          )}
        </span>
      </span>
      {node.children.length > 0 && !isCollapsed && (
        <ul className="tree">
          {node.children.map((child) => (
            <NoteTreeItem
              key={child.path}
              node={child}
              selectedPath={selectedPath}
              onSelect={onSelect}
              onMutate={onMutate}
              collapsed={collapsed}
              onToggle={onToggle}
              order={order}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** The Stout brand lockup at the top of the navigation panel. */
function BrandHeader({ expanded, onToggle }: { expanded: boolean; onToggle: () => void }) {
  return (
    <div className="brand">
      <div className="brand__mark" aria-hidden="true">
        <BrandIcon size={18} />
      </div>
      <div className="brand__text">
        <h1 className="brand__name">Stout</h1>
        <p className="brand__sub">Personal Notes</p>
      </div>
      <button type="button" className="panel-toggle desktop-control"
        aria-label={expanded ? "Collapse navigation" : "Expand navigation"}
        aria-expanded={expanded} aria-controls="workspace-navigation-content" onClick={onToggle}>
        <NavigationIcon />
      </button>
    </div>
  );
}

/**
 * The left navigation panel: brand, the "New Note" CTA (creates under the root
 * note), the search box, and the note tree with per-node create/rename/move
 * affordances plus drag-and-drop / keyboard sibling reordering. All mutations
 * post through the mutation client, then reselect the affected note and reload
 * the (reshaped) tree.
 */
function NavPanel({
  treeResult,
  selectedPath,
  expanded,
  onToggle,
  onSelect,
  onReload,
  onCreateTopLevel,
  debounceMs,
  fetchImpl,
}: {
  treeResult: TreeFetched;
  selectedPath: string | null;
  expanded: boolean;
  onToggle: () => void;
  onSelect: (path: string) => void;
  onReload: () => void;
  /**
   * Creates a top-level note and opens it for titling. Rejects with the
   * server's message, which the nav panel shows inline.
   */
  onCreateTopLevel?: () => Promise<void>;
  debounceMs?: number;
  fetchImpl?: typeof fetch;
}) {
  const [error, setError] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(readCollapsedTree);
  // The in-app prompt dialog. We can't use window.prompt() — it's unsupported
  // in the Electron renderer (and blocks the event loop in the browser) — so a
  // pending mutation opens a small modal that collects the name/target.
  const [pending, setPending] = useState<PendingMutation | null>(null);
  // The note being dragged and where it would land, for sibling reordering.
  const [dragging, setDragging] = useState<NoteNode | null>(null);
  const [dropHint, setDropHint] = useState<{
    path: string;
    position: "before" | "after";
  } | null>(null);

  const handleMutate = useCallback((kind: TreeMutation, node: NoteNode) => {
    if (kind === "create") {
      setPending({
        kind,
        node,
        label: `New note under "${node.title || "Home"}"`,
        initial: "",
        submitLabel: "Create",
        allowEmpty: false,
      });
    } else if (kind === "rename") {
      setPending({
        kind,
        node,
        label: `Rename "${node.title}" to`,
        initial: node.title,
        submitLabel: "Rename",
        allowEmpty: false,
      });
    } else {
      setPending({
        kind,
        node,
        label: `Move "${node.title}" under which note? (blank = Home)`,
        initial: "",
        submitLabel: "Move",
        allowEmpty: true,
      });
    }
  }, []);

  const submitPending = useCallback(
    (value: string) => {
      if (pending === null) return;
      const { kind, node } = pending;
      setPending(null);
      // Reselect the affected note and refetch the (reshaped) tree on success;
      // surface a rejected mutation (duplicate/invalid name, illegal move) inline.
      const select = (res: { path: string }): void => {
        setError(null);
        onSelect(res.path);
        onReload();
      };
      const run = async (): Promise<void> => {
        if (kind === "create") {
          if (value.trim() === "") return;
          return select(await postNoteCreate(node.path, value, fetchImpl));
        }
        if (kind === "rename") {
          if (value.trim() === "") return;
          return select(await postNoteRename(node.path, value, fetchImpl));
        }
        return select(await postNoteMove(node.path, value.trim(), fetchImpl));
      };
      run().catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
      });
    },
    [pending, onSelect, onReload, fetchImpl],
  );

  const root = treeResult.state === "ready" ? treeResult.tree.root : null;

  useEffect(() => {
    if (root === null) return;
    const valid = new Set<string>();
    const visit = (node: NoteNode): void => {
      if (node.kind === "parent" && node.children.length > 0) valid.add(node.path);
      node.children.forEach(visit);
    };
    visit(root);
    const next = new Set([...collapsed].filter((path) => valid.has(path) && !isAncestor(path, selectedPath)));
    if (next.size !== collapsed.size) setCollapsed(next);
    try { localStorage.setItem(collapsedTreeKey, JSON.stringify([...next])); } catch { /* storage may be unavailable */ }
  }, [root, selectedPath, collapsed]);

  const toggleTree = (path: string): void => {
    setCollapsed((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  /** The children of the note at `parentPath`, from the loaded tree. */
  const siblingsOf = useCallback(
    (parentPath: string): NoteNode[] | null => {
      if (root === null) return null;
      const parentNode = findTreeNode(root, parentPath);
      return parentNode === null ? null : parentNode.children;
    },
    [root],
  );

  /** Persist a new sibling order, then reload the tree (and surface a rejection inline). */
  const postOrder = useCallback(
    (parentPath: string, next: string[]): void => {
      setDragging(null);
      setDropHint(null);
      postNoteOrder(parentPath, next, fetchImpl)
        .then(() => {
          setError(null);
          onReload();
        })
        .catch((err: unknown) => {
          setError(err instanceof Error ? err.message : String(err));
        });
    },
    [fetchImpl, onReload],
  );

  const handleDragStart = useCallback((node: NoteNode): void => {
    setDragging(node);
    setDropHint(null);
  }, []);

  const handleDragEnd = useCallback((): void => {
    setDragging(null);
    setDropHint(null);
  }, []);

  const handleDragOverRow = useCallback(
    (node: NoteNode, event: DragEvent<HTMLElement>): void => {
      if (dragging === null || dragging.path === node.path) return;
      // Reordering is within one sibling group; other rows never accept a drop
      // (a cross-parent change is the explicit "move" affordance instead).
      if (parentOfPath(node.path) !== parentOfPath(dragging.path)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      const rect = event.currentTarget.getBoundingClientRect();
      const position: "before" | "after" =
        event.clientY < rect.top + rect.height / 2 ? "before" : "after";
      setDropHint((previous) =>
        previous !== null &&
        previous.path === node.path &&
        previous.position === position
          ? previous
          : { path: node.path, position },
      );
    },
    [dragging],
  );

  const handleDropRow = useCallback((): void => {
    if (dragging === null || dropHint === null) return;
    const parentPath = parentOfPath(dragging.path);
    const siblings = siblingsOf(parentPath);
    if (siblings === null) return;
    // Indices are computed against the siblings *without* the dragged note,
    // so the insertion lands on the side of the target the pointer named.
    const others = siblings.filter((child) => child.path !== dragging.path);
    const targetIndex = others.findIndex((child) => child.path === dropHint.path);
    if (targetIndex === -1) return;
    const insertAt = dropHint.position === "before" ? targetIndex : targetIndex + 1;
    const next = [
      ...others.slice(0, insertAt),
      dragging,
      ...others.slice(insertAt),
    ];
    postOrder(
      parentPath,
      next.map((child) => child.path),
    );
  }, [dragging, dropHint, siblingsOf, postOrder]);

  const handleKeyboardMove = useCallback(
    (node: NoteNode, event: KeyboardEvent<HTMLElement>): void => {
      if (!event.altKey) return;
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
      const parentPath = parentOfPath(node.path);
      const siblings = siblingsOf(parentPath);
      if (siblings === null) return;
      // The keyboard equivalent of a drag: one slot up or down among the
      // note's siblings, with the same persisted result.
      const next = moveSiblingOrder(
        siblings.map((child) => child.path),
        node.path,
        event.key === "ArrowUp" ? "up" : "down",
      );
      if (next === null) return;
      event.preventDefault();
      postOrder(parentPath, next);
    },
    [siblingsOf, postOrder],
  );

  const orderProps: TreeOrderProps = {
    dragging,
    dropHint,
    onDragStart: handleDragStart,
    onDragEnd: handleDragEnd,
    onDragOverRow: handleDragOverRow,
    onDropRow: handleDropRow,
    onKeyboardMove: handleKeyboardMove,
  };

  return (
    <>
    <aside
      className="panel panel--nav"
      id="workspace-navigation"
      data-testid="nav-panel"
      aria-label="Navigation"
    >
      <div className="nav__header">
        <BrandHeader expanded={expanded} onToggle={onToggle} />
        <button
          type="button"
          className="btn btn--primary nav__new"
          disabled={root === null || onCreateTopLevel === undefined}
          onClick={() => {
            if (onCreateTopLevel === undefined) return;
            void onCreateTopLevel().catch((err: unknown) => {
              setError(err instanceof Error ? err.message : String(err));
            });
          }}
        >
          <span className="btn__icon" aria-hidden="true"><PlusIcon size={14} /></span>
          New Note
        </button>
      </div>
      <div className="panel__scroll nav__content" id="workspace-navigation-content">
        <div className="nav__body">
          <SearchPanel onSelect={onSelect} debounceMs={debounceMs} fetchImpl={fetchImpl} />
          <nav aria-label="Notes">
            <h2 className="nav-heading">Files</h2>
            {error !== null && (
              <p role="alert" className="alert">
                {error}
              </p>
            )}
            {treeResult.state === "loading" && <p className="muted">Loading notes…</p>}
            {treeResult.state === "error" && (
              <p role="alert" className="alert">
                Could not load notes: {treeResult.message}
              </p>
            )}
            {treeResult.state === "ready" && (
              <ul className="tree">
                <NoteTreeItem
                  node={treeResult.tree.root}
                  selectedPath={selectedPath}
                  onSelect={onSelect}
                  onMutate={handleMutate}
                  collapsed={collapsed}
                  onToggle={toggleTree}
                  order={orderProps}
                />
              </ul>
            )}
          </nav>
        </div>
      </div>
    </aside>
    {pending !== null && (
      <PromptDialog
        pending={pending}
        onSubmit={submitPending}
        onCancel={() => setPending(null)}
      />
    )}
    </>
  );
}

/** One ranked search hit: the note's title over a snippet; click to open it. */
function SearchResultItem({
  result,
  onSelect,
}: {
  result: SearchResult;
  onSelect: (path: string) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className="search-result"
        data-testid="search-result"
        data-result-path={result.path}
        onClick={() => onSelect(result.path)}
      >
        <span className="search-result__title">{result.title || "Home"}</span>
        <span className="search-result__snippet">{result.snippet}</span>
      </button>
    </li>
  );
}

/**
 * The search box and its ranked results. Typing queries the index (debounced);
 * clicking a result opens that note in the center panel. The result list reports
 * which ranking actually ran (semantic, or the keyword fallback) so a degraded
 * model is visible rather than silent.
 */
function SearchPanel({
  onSelect,
  debounceMs,
  fetchImpl,
}: {
  onSelect: (path: string) => void;
  debounceMs?: number;
  fetchImpl?: typeof fetch;
}) {
  const [query, setQuery] = useState("");
  const result = useSearch(query, { debounceMs, fetchImpl });

  return (
    <section aria-label="Search" className="search">
      <input
        type="search"
        aria-label="Search notes"
        placeholder="Search notes…"
        data-testid="search-input"
        className="search__input"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      <span className="search__icon" aria-hidden="true">
        <SearchIcon size={14} />
      </span>
      {result.state === "loading" && (
        <p data-testid="search-status" className="search-meta">
          Searching…
        </p>
      )}
      {result.state === "error" && (
        <p role="alert" className="alert">
          Search failed: {result.message}
        </p>
      )}
      {result.state === "ready" && (
        <div data-testid="search-results" className="search-results">
          {result.response.results.length === 0 ? (
            <p data-testid="search-empty" className="search-meta">
              No matches.
            </p>
          ) : (
            <>
              <p className="search-meta">
                {result.response.results.length} result
                {result.response.results.length === 1 ? "" : "s"} ·{" "}
                <span data-testid="search-mode">{result.response.mode}</span>
              </p>
              <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {result.response.results.map((hit) => (
                  <SearchResultItem key={hit.path} result={hit} onSelect={onSelect} />
                ))}
              </ul>
            </>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The center panel: renders the selected note (header + editor) or an empty
 * prompt. The note fetch is lifted to {@link App}, so the same result drives both
 * this panel and the contextual utilities panel.
 */
function NotePanel({
  result,
  treeResult,
  onSelect,
  Editor,
  debounceMs,
  wikiLinks,
  fetchImpl,
  wide,
  onToggleWide,
  metadataOpen,
  onMetadataOpenChange,
  titleFocusPath,
  titleFallback,
  onTitleFocusHandled,
  onTitleSettled,
}: {
  result: NoteFetched;
  treeResult: TreeFetched;
  onSelect: (path: string) => void;
  Editor: EditorComponent;
  debounceMs?: number;
  wikiLinks?: WikiLinkContext;
  fetchImpl?: typeof fetch;
  wide: boolean;
  onToggleWide: () => void;
  metadataOpen: boolean;
  onMetadataOpenChange: (open: boolean) => void;
  /** The note whose Title field should take the caret (a freshly created one). */
  titleFocusPath: string | null;
  /** The day title a freshly created note falls back to when left untitled. */
  titleFallback: { path: string; label: string } | null;
  /** Called once the Title field has taken the caret. */
  onTitleFocusHandled: () => void;
  /** Called once the note's title is settled (typed, or the fallback applied). */
  onTitleSettled: () => void;
}) {
  return (
    <section aria-label="Note" className="note-section">
      {result.state === "idle" && (
        <p data-testid="note-empty" className="note-empty muted">
          Select a note to open it.
        </p>
      )}
      {result.state === "loading" && <p className="note-empty muted">Loading note…</p>}
      {result.state === "error" && (
        <p role="alert" className="alert" style={{ padding: "var(--panel-padding)" }}>
          Could not load note: {result.message}
        </p>
      )}
      {result.state === "ready" && (
        // Keyed on the note identity so switching notes remounts the editor with
        // fresh draft state and ends the prior autosave session.
        <LoadedNote
          key={result.note.path}
          note={result.note}
          treeResult={treeResult}
          onSelect={onSelect}
          Editor={Editor}
          debounceMs={debounceMs}
          wikiLinks={wikiLinks}
          fetchImpl={fetchImpl}
          wide={wide}
          onToggleWide={onToggleWide}
          metadataOpen={metadataOpen}
          onMetadataOpenChange={onMetadataOpenChange}
          titleFocus={titleFocusPath === result.note.path}
          titleFallbackLabel={
            titleFallback?.path === result.note.path
              ? titleFallback.label
              : undefined
          }
          onTitleFocusHandled={onTitleFocusHandled}
          onTitleSettled={onTitleSettled}
        />
      )}
    </section>
  );
}

/** Split a note's full Markdown into its frontmatter and frontmatter-free body. */
function splitFrontmatter(full: string): {
  frontmatter?: Frontmatter;
  body: string;
} {
  const doc = parseMarkdown(full);
  return {
    frontmatter: doc.frontmatter,
    body: serializeMarkdown({ blocks: doc.blocks }),
  };
}

/** Recombine the (unchanged) frontmatter with an edited body into full Markdown. */
function recomposeNote(
  frontmatter: Frontmatter | undefined,
  body: string,
): string {
  return serializeMarkdown({ frontmatter, blocks: parseMarkdown(body).blocks });
}

interface BreadcrumbSegment {
  path: string;
  label: string;
  current: boolean;
}

function ancestryTrail(
  node: NoteNode,
  targetPath: string,
  trail: NoteNode[] = [],
): NoteNode[] | null {
  const next = [...trail, node];
  if (node.path === targetPath) return next;
  for (const child of node.children) {
    const found = ancestryTrail(child, targetPath, next);
    if (found) return found;
  }
  return null;
}

function fallbackBreadcrumbs(path: string): BreadcrumbSegment[] {
  if (path === "") return [{ path: "", label: "Home", current: true }];
  const parts = path.split("/").filter((part) => part.length > 0);
  const segments: BreadcrumbSegment[] = [{ path: "", label: "Home", current: false }];
  let running = "";
  for (const part of parts) {
    running = running === "" ? part : `${running}/${part}`;
    segments.push({ path: running, label: deriveTitle(part), current: false });
  }
  segments[segments.length - 1].current = true;
  return segments;
}

function breadcrumbsFor(path: string, treeResult: TreeFetched): BreadcrumbSegment[] {
  if (treeResult.state !== "ready") return fallbackBreadcrumbs(path);
  const trail = ancestryTrail(treeResult.tree.root, path);
  if (trail === null) return fallbackBreadcrumbs(path);
  return trail.map((node, index) => ({
    path: node.path,
    label: node.path === "" ? "Home" : node.title,
    current: index === trail.length - 1,
  }));
}

function normalizeTagInput(value: string): string {
  return value.trim().replace(/^#+/u, "");
}

function trimToUndefined(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

function canonicalFrontmatter(frontmatter: Frontmatter | undefined): Frontmatter | undefined {
  if (frontmatter === undefined) return undefined;
  const next: Frontmatter = {
    title: frontmatter.title,
    tags: [...frontmatter.tags],
    created: frontmatter.created,
    updated: frontmatter.updated,
    extra: frontmatter.extra,
  };
  const hasKnown =
    next.title !== undefined ||
    next.created !== undefined ||
    next.updated !== undefined ||
    next.tags.length > 0;
  const hasExtra = next.extra !== undefined && Object.keys(next.extra).length > 0;
  return hasKnown || hasExtra ? next : undefined;
}

/** The note's display title: its frontmatter `title`, else derived from its path. */
function displayTitle(path: string, frontmatter?: Frontmatter): string {
  if (frontmatter?.title) return frontmatter.title;
  if (path === "") return "Home";
  return deriveTitle(path.slice(path.lastIndexOf("/") + 1));
}

/**
 * The placeholder name a fresh top-level note carries until it is titled.
 */
const UNTITLED_NOTE_NAME = "Untitled";

/**
 * The first free placeholder name for a new top-level note: "Untitled",
 * "Untitled 2", "Untitled 3", ...
 *
 * A note's tree path is its slug, so comparing the candidate's slug against
 * the root's children is an exact check against what already exists. The
 * server rejects a duplicate name, and the placeholder must not collide.
 */
function untitledNoteName(root: NoteNode): string {
  const taken = new Set(root.children.map((child) => child.path));
  let name = UNTITLED_NOTE_NAME;
  let counter = 2;
  while (taken.has(slugifyNoteName(name))) {
    name = `${UNTITLED_NOTE_NAME} ${counter}`;
    counter += 1;
  }
  return name;
}

/** A file name without its extension, for an embedded image's alt text. */
function altText(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

/** Append an embedded-image Markdown block referencing `storagePath` to `body`. */
function appendImage(body: string, storagePath: string, name: string): string {
  const image = `![${altText(name)}](${storagePath})`;
  const trimmed = body.replace(/\n+$/u, "");
  return trimmed.length > 0 ? `${trimmed}\n\n${image}\n` : `${image}\n`;
}

/** Read a File's bytes as a base64 string (the data-URL prefix stripped). */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const data = reader.result;
      if (typeof data !== "string") {
        reject(new Error("could not read file"));
        return;
      }
      const comma = data.indexOf(",");
      resolve(comma >= 0 ? data.slice(comma + 1) : data);
    };
    reader.onerror = () => reject(reader.error ?? new Error("file read failed"));
    reader.readAsDataURL(file);
  });
}

function NoteHeader({
  title,
  tags,
  breadcrumbs,
  created,
  updated,
  wide,
  onToggleWide,
  metadataOpen,
  onToggleMetadata,
  onSelect,
  children,
}: {
  title: string;
  tags: string[];
  breadcrumbs: BreadcrumbSegment[];
  created?: string;
  updated?: string;
  wide: boolean;
  onToggleWide: () => void;
  metadataOpen: boolean;
  onToggleMetadata: () => void;
  onSelect: (path: string) => void;
  children: ReactNode;
}) {
  const hasDates = created !== undefined || updated !== undefined;
  return (
    <header className="note-header">
      <div className="note-header__top">
        <nav aria-label="Breadcrumb" data-testid="note-breadcrumbs" className="breadcrumbs">
          {breadcrumbs.map((segment, index) => (
            <span key={segment.path} className="breadcrumbs__segment">
              {index > 0 && (
                <span className="breadcrumbs__sep" aria-hidden="true">
                  <ChevronRightIcon size={12} />
                </span>
              )}
              {segment.current ? (
                <span aria-current="page" className="breadcrumbs__current">
                  {index === 0 ? <HomeIcon size={13} className="breadcrumbs__home" /> : null}
                  {segment.label}
                </span>
              ) : (
                <button
                  type="button"
                  className="breadcrumbs__link"
                  onClick={() => onSelect(segment.path)}
                >
                  {index === 0 ? <HomeIcon size={13} className="breadcrumbs__home" /> : null}
                  {segment.label}
                </button>
              )}
            </span>
          ))}
        </nav>
        <div className="note-header__actions">
          <button type="button" className="btn btn--layout" aria-pressed={wide} onClick={onToggleWide}>
            <WideIcon size={13} /> Wide note
          </button>
          <button
            type="button"
            className="metadata-toggle"
            data-testid="metadata-toggle"
            aria-expanded={metadataOpen}
            aria-controls="note-metadata-editor"
            onClick={onToggleMetadata}
          >
            <MetadataIcon size={14} />
            Metadata
            <ChevronDownIcon size={12} className={metadataOpen ? "is-open" : ""} />
          </button>
        </div>
      </div>
      {hasDates && (
        <div className="note-dates" data-testid="note-dates">
          {created !== undefined && (
            <span className="note-date-pill"><CalendarIcon size={12} />Created: {created}</span>
          )}
          {updated !== undefined && (
            <span className="note-date-pill"><ClockIcon size={12} />Updated: {updated}</span>
          )}
        </div>
      )}
      <h1 data-testid="note-title-heading" className="note-title">
        {title}
      </h1>
      {tags.length > 0 && (
        <div data-testid="note-tags" className="note-tags">
          {tags.map((tag) => (
            <span key={tag} data-testid="note-tag" className="tag-chip">
              <TagIcon size={12} />#{tag}
            </span>
          ))}
        </div>
      )}
      {metadataOpen && children}
    </header>
  );
}

/** File-picker affordance that uploads an image attachment and reports errors. */
function AttachmentUpload({
  onUpload,
  error,
}: {
  onUpload: (file: File) => void;
  error: string | null;
}) {
  return (
    <div className="note-toolbar">
      <label className="attach">
        <AttachIcon size={13} />
        Attach image
        <input
          type="file"
          accept="image/*"
          data-testid="attachment-input"
          style={{ display: "none" }}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onUpload(file);
          }}
        />
      </label>
      {error !== null && (
        <span role="alert" className="attach__error">
          {error}
        </span>
      )}
    </div>
  );
}

/**
 * Render a loaded note: its frontmatter as a header (title + tag chips), an
 * attachment uploader, and the editor over the frontmatter-free body. The body
 * is held as local draft state so an uploaded image can be appended and shown
 * live; every change recombines the frontmatter and drives the autosave session.
 */
function LoadedNote({
  note,
  treeResult,
  onSelect,
  Editor,
  debounceMs,
  wikiLinks,
  fetchImpl,
  wide,
  onToggleWide,
  metadataOpen,
  onMetadataOpenChange,
  titleFocus,
  titleFallbackLabel,
  onTitleFocusHandled,
  onTitleSettled,
}: {
  note: NoteContentResponse;
  treeResult: TreeFetched;
  onSelect: (path: string) => void;
  Editor: EditorComponent;
  debounceMs?: number;
  wikiLinks?: WikiLinkContext;
  fetchImpl?: typeof fetch;
  wide: boolean;
  onToggleWide: () => void;
  metadataOpen: boolean;
  onMetadataOpenChange: (open: boolean) => void;
  /** Whether this note's Title field should take the caret. */
  titleFocus: boolean;
  /** The day title this note falls back to when it is left untitled. */
  titleFallbackLabel: string | undefined;
  /** Called once the Title field has taken the caret. */
  onTitleFocusHandled: () => void;
  /** Called once the note's title is settled (typed, or the fallback applied). */
  onTitleSettled: () => void;
}) {
  const { frontmatter: initialFrontmatter, body: initialBody } = useMemo(
    () => splitFrontmatter(note.markdown),
    [note.markdown],
  );
  const [frontmatter, setFrontmatter] = useState<Frontmatter | undefined>(
    initialFrontmatter,
  );
  const frontmatterRef = useRef(frontmatter);
  frontmatterRef.current = frontmatter;
  const [body, setBody] = useState(initialBody);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [tagInput, setTagInput] = useState("");
  // A freshly created note takes the caret in the Title field, so a title can
  // be typed straight away (issue #15).
  const titleInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!titleFocus) return;
    const input = titleInputRef.current;
    if (input === null) return;
    input.focus();
    input.select();
    onTitleFocusHandled();
  }, [titleFocus, onTitleFocusHandled]);

  const breadcrumbs = useMemo(
    () => breadcrumbsFor(note.path, treeResult),
    [note.path, treeResult],
  );

  // Drive the autosave/squash session off the loaded note's full Markdown.
  const onSync = useNoteSync(note.path, note.markdown, { debounceMs, fetchImpl });
  const emitChange = useCallback(
    (nextFrontmatter: Frontmatter | undefined, nextBody: string) => {
      const normalized = nextFrontmatter
        ? canonicalFrontmatter({
            ...nextFrontmatter,
            title: nextFrontmatter.title ? trimToUndefined(nextFrontmatter.title) : undefined,
            created: nextFrontmatter.created
              ? trimToUndefined(nextFrontmatter.created)
              : undefined,
            updated: nextFrontmatter.updated
              ? trimToUndefined(nextFrontmatter.updated)
              : undefined,
          })
        : undefined;
      onSync(recomposeNote(normalized, nextBody));
    },
    [onSync],
  );

  const updateFrontmatter = useCallback(
    (next: Frontmatter | undefined) => {
      const canonical = canonicalFrontmatter(next);
      frontmatterRef.current = canonical;
      setFrontmatter(canonical);
      emitChange(canonical, bodyRef.current);
    },
    [emitChange],
  );

  const handleEditorChange = useCallback(
    (nextBody: string) => {
      setBody(nextBody);
      emitChange(frontmatterRef.current, nextBody);
    },
    [emitChange],
  );

  const handleUpload = useCallback(
    (file: File) => {
      void (async () => {
        try {
          const dataBase64 = await fileToBase64(file);
          const { path } = await postAttachment(file.name, dataBase64, fetchImpl);
          // Read the latest body off the ref: the upload is async, so the user
          // may have edited since it started.
          const next = appendImage(bodyRef.current, path, file.name);
          setBody(next);
          emitChange(frontmatterRef.current, next);
          setUploadError(null);
        } catch (err) {
          setUploadError(err instanceof Error ? err.message : String(err));
        }
      })();
    },
    [emitChange, fetchImpl],
  );

  const handleAddTag = useCallback(() => {
    const tag = normalizeTagInput(tagInput);
    if (tag === "") return;
    const existing = frontmatter?.tags ?? [];
    if (existing.includes(tag)) {
      setTagInput("");
      return;
    }
    updateFrontmatter({
      tags: [...existing, tag],
      title: frontmatter?.title,
      created: frontmatter?.created,
      updated: frontmatter?.updated,
      extra: frontmatter?.extra,
    });
    setTagInput("");
  }, [tagInput, frontmatter, updateFrontmatter]);

  const removeTag = useCallback(
    (tag: string) => {
      const existing = (frontmatter?.tags ?? []).filter((item) => item !== tag);
      updateFrontmatter({
        tags: existing,
        title: frontmatter?.title,
        created: frontmatter?.created,
        updated: frontmatter?.updated,
        extra: frontmatter?.extra,
      });
    },
    [frontmatter, updateFrontmatter],
  );

  return (
    <article data-testid="note-content" data-note-path={note.path}>
      <NoteHeader
        title={displayTitle(note.path, frontmatter)}
        tags={frontmatter?.tags ?? []}
        breadcrumbs={breadcrumbs}
        created={frontmatter?.created}
        updated={frontmatter?.updated}
        wide={wide}
        onToggleWide={onToggleWide}
        metadataOpen={metadataOpen}
        onToggleMetadata={() => onMetadataOpenChange(!metadataOpen)}
        onSelect={onSelect}
      >
        <section
          id="note-metadata-editor"
          data-testid="note-metadata-editor"
          className="metadata-editor"
          onKeyDown={(event) => {
            if (event.key === "Escape") onMetadataOpenChange(false);
          }}
        >
          <div className="metadata-field">
            <label htmlFor="metadata-title-input">Title</label>
            <input
              id="metadata-title-input"
              ref={titleInputRef}
              data-testid="metadata-title-input"
              aria-label="Title"
              type="text"
              value={frontmatter?.title ?? ""}
              onChange={(event) => {
                // A typed title takes over from the date fallback.
                if (event.target.value.trim() !== "") onTitleSettled();
                updateFrontmatter({
                  tags: frontmatter?.tags ?? [],
                  title: event.target.value === "" ? undefined : event.target.value,
                  created: frontmatter?.created,
                  updated: frontmatter?.updated,
                  extra: frontmatter?.extra,
                });
              }}
              onBlur={(event) => {
                const value = event.target.value.trim();
                // Left untitled: a fresh note falls back to the day it was made.
                if (value === "" && titleFallbackLabel !== undefined) {
                  onTitleSettled();
                  updateFrontmatter({
                    tags: frontmatter?.tags ?? [],
                    title: titleFallbackLabel,
                    created: frontmatter?.created,
                    updated: frontmatter?.updated,
                    extra: frontmatter?.extra,
                  });
                  return;
                }
                updateFrontmatter({
                  tags: frontmatter?.tags ?? [],
                  title: trimToUndefined(value),
                  created: frontmatter?.created,
                  updated: frontmatter?.updated,
                  extra: frontmatter?.extra,
                });
              }}
            />
          </div>

          <div className="metadata-field" data-testid="metadata-tags-editor">
            <label>Tags</label>
            <div className="metadata-tags-list">
              {(frontmatter?.tags ?? []).map((tag) => (
                <span key={tag} className="tag-chip tag-chip--editable">
                  <TagIcon size={12} />#{tag}
                  <button
                    type="button"
                    className="metadata-tag-remove"
                    aria-label={`Remove tag ${tag}`}
                    onClick={() => removeTag(tag)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
            <div className="metadata-tag-input-row">
              <input
                type="text"
                data-testid="metadata-tag-input"
                value={tagInput}
                onChange={(event) => setTagInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    handleAddTag();
                  }
                }}
              />
              <button type="button" className="btn metadata-add-tag" onClick={handleAddTag}>
                Add
              </button>
            </div>
          </div>

          <div className="metadata-grid">
            <div className="metadata-field">
              <label htmlFor="metadata-created-input">Created</label>
              <input
                id="metadata-created-input"
                data-testid="metadata-created-input"
                type="text"
                value={frontmatter?.created ?? ""}
                onChange={(event) =>
                  updateFrontmatter({
                    tags: frontmatter?.tags ?? [],
                    title: frontmatter?.title,
                    created: event.target.value === "" ? undefined : event.target.value,
                    updated: frontmatter?.updated,
                    extra: frontmatter?.extra,
                  })
                }
                onBlur={(event) =>
                  updateFrontmatter({
                    tags: frontmatter?.tags ?? [],
                    title: frontmatter?.title,
                    created: trimToUndefined(event.target.value),
                    updated: frontmatter?.updated,
                    extra: frontmatter?.extra,
                  })
                }
              />
            </div>
            <div className="metadata-field">
              <label htmlFor="metadata-updated-input">Updated</label>
              <input
                id="metadata-updated-input"
                data-testid="metadata-updated-input"
                type="text"
                value={frontmatter?.updated ?? ""}
                onChange={(event) =>
                  updateFrontmatter({
                    tags: frontmatter?.tags ?? [],
                    title: frontmatter?.title,
                    created: frontmatter?.created,
                    updated: event.target.value === "" ? undefined : event.target.value,
                    extra: frontmatter?.extra,
                  })
                }
                onBlur={(event) =>
                  updateFrontmatter({
                    tags: frontmatter?.tags ?? [],
                    title: frontmatter?.title,
                    created: frontmatter?.created,
                    updated: trimToUndefined(event.target.value),
                    extra: frontmatter?.extra,
                  })
                }
              />
            </div>
          </div>
        </section>
      </NoteHeader>
      <AttachmentUpload onUpload={handleUpload} error={uploadError} />
      <div className="editor-article">
        <Editor markdown={body} onChange={handleEditorChange} wikiLinks={wikiLinks} />
      </div>
    </article>
  );
}

/** A note's heading, flattened for the utilities-panel outline. */
interface OutlineEntry {
  level: number;
  text: string;
}

/** Strip inline Markdown markers from a heading's text (`**Bold**` → `Bold`). */
function inlinePlainText(text: string): string {
  return parseInline(text)
    .map((span) => span.text)
    .join("");
}

/** Flatten a note's headings into an outline (table of contents). Pure. */
function noteOutline(markdown: string): OutlineEntry[] {
  return parseMarkdown(markdown).blocks.flatMap((block) =>
    block.type === "heading"
      ? [{ level: block.level, text: inlinePlainText(block.text) }]
      : [],
  );
}

/** Find a note in the tree by its identity `path`, or `null` if absent. */
function findNode(node: NoteNode, path: string): NoteNode | null {
  if (node.path === path) return node;
  for (const child of node.children) {
    const found = findNode(child, path);
    if (found) return found;
  }
  return null;
}

/** Map every note's identity `path` → display title, for link rows. */
function pathTitleMap(root: NoteNode): Map<string, string> {
  const map = new Map<string, string>();
  const visit = (node: NoteNode): void => {
    map.set(node.path, node.title);
    node.children.forEach(visit);
  };
  visit(root);
  return map;
}

/** A single key/value row in the utilities-panel "Details" section. */
function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className="detail-row" data-testid="utility-detail">
      <span className="detail-row__key">{label}</span>
      <span className="detail-row__value">{value}</span>
    </div>
  );
}

/** Identity / backing file / kind of the selected note, from the tree. */
function DetailsSection({
  node,
  selected,
}: {
  node: NoteNode | null;
  selected: string;
}) {
  return (
    <section aria-label="Details" className="utility-section">
      <h3 className="utility-section__heading"><DetailsIcon size={13} />Details</h3>
      <div>
        <Detail label="Identity" value={selected === "" ? "(root)" : selected} />
        <Detail label="File" value={node?.file ?? "—"} />
        <Detail label="Kind" value={node?.kind ?? "—"} />
        {node?.kind === "parent" && (
          <Detail label="Children" value={String(node.children.length)} />
        )}
      </div>
    </section>
  );
}

/** The selected note's heading outline (table of contents). */
function OutlineSection({ outline }: { outline: OutlineEntry[] }) {
  return (
    <section aria-label="Outline" className="utility-section">
      <h3 className="utility-section__heading"><OutlineIcon size={13} />Outline</h3>
      {outline.length === 0 ? (
        <p className="utility-empty">No headings yet.</p>
      ) : (
        <ul className="outline" data-testid="note-outline">
          {outline.map((entry, index) => (
            <li
              key={`${index}-${entry.text}`}
              className="outline__item"
              data-level={entry.level}
            >
              {entry.text}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/**
 * The selected note's links, from the whole-repo link graph: who links **to** it
 * (backlinks), what it links **to** (outbound), and any **broken** targets.
 * Resolved rows navigate; broken rows are flagged. Reflects committed content.
 */
function LinksSection({
  outbound,
  backlinks,
  broken,
  titleFor,
  onSelect,
}: {
  outbound: string[];
  backlinks: string[];
  broken: string[];
  titleFor: (path: string) => string;
  onSelect: (path: string) => void;
}) {
  const empty =
    outbound.length === 0 && backlinks.length === 0 && broken.length === 0;
  return (
    <section aria-label="Links" className="utility-section">
      <h3 className="utility-section__heading"><LinksIcon size={13} />Links</h3>
      {empty && <p className="utility-empty">No links to or from this note.</p>}
      {backlinks.length > 0 && (
        <>
          <p className="utility-subheading">Linked from</p>
          <ul className="links" data-testid="backlinks">
            {backlinks.map((path) => (
              <li key={`b-${path}`}>
                <button
                  type="button"
                  className="link-row"
                  data-testid="backlink"
                  data-path={path}
                  onClick={() => onSelect(path)}
                >
                  <span className="link-row__icon" aria-hidden="true">
                    ←
                  </span>
                  {titleFor(path)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {outbound.length > 0 && (
        <>
          <p className="utility-subheading">Links to</p>
          <ul className="links" data-testid="outbound-links">
            {outbound.map((path) => (
              <li key={`o-${path}`}>
                <button
                  type="button"
                  className="link-row"
                  data-testid="outbound-link"
                  data-path={path}
                  onClick={() => onSelect(path)}
                >
                  <span className="link-row__icon" aria-hidden="true">
                    →
                  </span>
                  {titleFor(path)}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {broken.length > 0 && (
        <>
          <p className="utility-subheading">Broken</p>
          <ul className="links" data-testid="broken-links">
            {broken.map((target, index) => (
              <li
                key={`x-${index}-${target}`}
                className="link-row link-row--broken"
                data-testid="broken-link"
              >
                <span className="link-row__icon" aria-hidden="true">
                  ⚠
                </span>
                {target}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** Walking-skeleton service health, kept in the utilities panel's footer. */
function HealthSection({ health }: { health: Fetched }) {
  return (
    <section aria-label="System" className="utility-section">
      <h3 className="utility-section__heading"><SystemIcon size={13} />System</h3>
      {health.state === "loading" && <p className="utility-empty">Checking health…</p>}
      {health.state === "error" && (
        <p role="alert" className="alert">
          Health check failed: {health.message}
        </p>
      )}
      {health.state === "ready" && (
        <dl className="health">
          <dt>Status</dt>
          <dd>
            <span
              className="health__dot"
              data-ok={health.health.status === "ok"}
              aria-hidden="true"
            />
            <span data-testid="status">{health.health.status}</span>
          </dd>
          <dt>Database</dt>
          <dd data-testid="database">
            {health.health.database ? "connected" : "unavailable"}
          </dd>
          <dt>Migration</dt>
          <dd data-testid="migration">{health.health.migration}</dd>
        </dl>
      )}
    </section>
  );
}

/**
 * The right contextual-utilities panel: everything about the **selected** note,
 * reusing data already loaded — its details (tree), heading outline (note body),
 * and links (link graph) — plus service health. Empty until a note is open.
 */
function UtilityPanel({
  expanded,
  onToggle,
  selected,
  noteResult,
  treeResult,
  linkGraph,
  onSelect,
  health,
  journal,
}: {
  expanded: boolean;
  onToggle: () => void;
  selected: string | null;
  noteResult: NoteFetched;
  treeResult: TreeFetched;
  linkGraph: LinkGraph;
  onSelect: (path: string) => void;
  health: Fetched;
  journal: {
    month: Date;
    today: Date;
    selectedKey: string | null;
    error: string | null;
    onPick: (dateKey: string) => void;
    onMonthChange: (month: Date) => void;
  };
}) {
  const root = treeResult.state === "ready" ? treeResult.tree.root : null;
  const node = root !== null && selected !== null ? findNode(root, selected) : null;
  // The days that already have a daily note, read off the loaded tree (no
  // extra request). The tree is refetched after a mutation, so the markers
  // follow it without a page reload.
  const markedDays = useMemo(
    () => (root !== null ? journalMarkedDays(root) : new Set<string>()),
    [root],
  );
  const titles = useMemo(
    () => (root !== null ? pathTitleMap(root) : new Map<string, string>()),
    [root],
  );
  const titleFor = useCallback(
    (path: string): string =>
      titles.get(path) ?? (path === "" ? "Home" : path),
    [titles],
  );

  const outline =
    noteResult.state === "ready" ? noteOutline(noteResult.note.markdown) : [];
  const outbound = linkGraph.edges
    .filter((edge) => edge.from === selected)
    .map((edge) => edge.to);
  const backlinks = linkGraph.edges
    .filter((edge) => edge.to === selected)
    .map((edge) => edge.from);
  const broken = linkGraph.broken
    .filter((link) => link.from === selected)
    .map((link) => link.target);

  return (
    <aside
      className="panel panel--utility"
      id="workspace-context"
      data-testid="utility-panel"
      aria-label="Note context"
    >
      <div className="utility__header">
        <span className="utility__title"><ContextIcon size={13} />Context</span>
        <button type="button" className="panel-toggle desktop-control"
          aria-label={expanded ? "Collapse context" : "Expand context"}
          aria-expanded={expanded} aria-controls="workspace-context-content" onClick={onToggle}>
          <ContextIcon />
        </button>
      </div>
      <div className="panel__scroll utility__content" id="workspace-context-content">
        <div className="utility__body">
          <JournalCalendar
            month={journal.month}
            today={journal.today}
            selectedKey={journal.selectedKey}
            markedKeys={markedDays}
            onPick={journal.onPick}
            onMonthChange={journal.onMonthChange}
          />
          {journal.error !== null && (
            <p className="utility-error" data-testid="journal-error">
              {journal.error}
            </p>
          )}
          {selected === null ? (
            <p className="utility-empty" data-testid="utility-empty">
              Open a note to see its context.
            </p>
          ) : (
            <>
              <DetailsSection node={node} selected={selected} />
              <OutlineSection outline={outline} />
              <LinksSection
                outbound={outbound}
                backlinks={backlinks}
                broken={broken}
                titleFor={titleFor}
                onSelect={onSelect}
              />
            </>
          )}
          <HealthSection health={health} />
        </div>
      </div>
    </aside>
  );
}

/** Which single panel is shown on a narrow (mobile) viewport. */
type MobilePane = "nav" | "editor" | "utility";

/**
 * The mobile pane switcher (hidden on desktop via CSS). On a narrow viewport the
 * workspace collapses to a single focused column; these tabs choose which panel —
 * navigation, editor, or context — is shown. Pure presentation state, identical
 * across runtimes.
 */
function MobileTabs({
  pane,
  onPane,
}: {
  pane: MobilePane;
  onPane: (pane: MobilePane) => void;
}) {
  const tabs: Array<[MobilePane, string]> = [
    ["nav", "Navigation"],
    ["editor", "Editor"],
    ["utility", "Context"],
  ];
  return (
    <nav className="mobile-tabs" aria-label="Workspace panels">
      {tabs.map(([id, label]) => (
        <button
          key={id}
          type="button"
          role="tab"
          className="mobile-tab"
          aria-selected={pane === id}
          onClick={() => onPane(id)}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

type WorkspacePreferences = { navigation: boolean; context: boolean; wide: boolean };
const defaultWorkspace: WorkspacePreferences = { navigation: false, context: true, wide: false };
const workspaceKey = "stout.workspace.v1";
function readWorkspace(): WorkspacePreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(workspaceKey) ?? "null");
    return Object.fromEntries(Object.entries(defaultWorkspace).map(([key, fallback]) =>
      [key, typeof saved?.[key] === "boolean" ? saved[key] : fallback])) as WorkspacePreferences;
  } catch { return defaultWorkspace; }
}

// Deliberate pull-to-reveal threshold for the expanded metadata editor.
// From the top edge (`scrollTop <= 1`), open only after either:
// - at least 2 distinct upward wheel impulses, OR
// - at least 160px accumulated upward pull,
// within a rolling 1000ms window.
const METADATA_REVEAL_WINDOW_MS = 1000;
const METADATA_REVEAL_MIN_WHEEL_IMPULSES = 2;
const METADATA_REVEAL_MIN_DELTA = 160;
const METADATA_COLLAPSE_SCROLL_TOP = 48;

export interface AppProps {
  /** Swappable editor seam; defaults to the TipTap implementation. */
  Editor?: EditorComponent;
  /**
   * Idle debounce (ms) before a buffered edit is autosaved to the note's wip
   * branch, and before a typed search query is sent. Defaults to
   * {@link DEFAULT_DEBOUNCE_MS} for autosave / {@link SEARCH_DEBOUNCE_MS} for
   * search; tests pass a small value for determinism.
   */
  debounceMs?: number;
  /**
   * Sink for conflict notifications. Called once on mount with a `notify` handle
   * the caller drives when a sync produces a conflict copy (see
   * {@link applyConflictResolution}); each call surfaces a non-blocking toast.
   * The server-backed web app leaves this unset (the server reconciles before
   * the client sees a conflict); the PWA offline runtime wires its sync
   * controller's conflict notifications into it. See ADR 0011.
   */
  onConflicts?: (notify: (notification: ConflictNotification) => void) => void;
  /**
   * The data source the whole UI reads and writes through: a `fetch`-shaped
   * seam. The server-backed web app and the Electron desktop leave this unset,
   * so it defaults to the global `fetch` and every hook/client talks to the live
   * `/api/*` HTTP surface unchanged. The **PWA offline runtime** injects an
   * in-browser adapter (`createBrowserApiFetch`) that routes the same `/api/*`
   * requests to the IndexedDB `BrowserGitEngine` — so there is one App, two
   * backends, and no UI fork. See ADR 0011.
   */
  fetchImpl?: typeof fetch;
}

export function App({
  Editor = TipTapEditor,
  debounceMs,
  onConflicts,
  fetchImpl = fetch,
}: AppProps = {}) {
  const [workspace, setWorkspace] = useState(readWorkspace);
  useEffect(() => {
    try { localStorage.setItem(workspaceKey, JSON.stringify(workspace)); } catch { /* private/full storage: keep session usable */ }
  }, [workspace]);
  const toggleWorkspace = (key: keyof WorkspacePreferences) =>
    setWorkspace((previous) => ({ ...previous, [key]: !previous[key] }));
  const health = useHealth(fetchImpl);
  const [selected, setSelected] = useState<string | null>(null);
  const [mobilePane, setMobilePane] = useState<MobilePane>("editor");
  const [metadataOpen, setMetadataOpen] = useState(false);
  // A freshly created note: the path whose Title field takes the caret, and
  // the day title it falls back to when the user leaves it untitled.
  const [titleFocusPath, setTitleFocusPath] = useState<string | null>(null);
  const [titleFallback, setTitleFallback] = useState<{
    path: string;
    label: string;
  } | null>(null);
  // Guards against a second create while one is in flight: the tree has not
  // reloaded yet, so the placeholder name would collide with the new note.
  const creatingNote = useRef(false);
  const revealStateRef = useRef({
    impulses: 0,
    delta: 0,
    windowStart: 0,
    lastTouchY: 0,
    touchFromTop: false,
  });
  // The note tree is fetched once here and shared by the nav (rendering), the
  // editor (wikilink resolution), and the utilities panel (details + link titles).
  // Bumping the token refetches the tree and link graph after a mutation.
  const [reloadToken, setReloadToken] = useState(0);
  const treeResult = useTree(fetchImpl, reloadToken);
  const noteResult = useNote(selected, fetchImpl);
  const linkGraph = useLinks(fetchImpl, reloadToken);
  const reloadTree = useCallback(() => setReloadToken((token) => token + 1), []);

  // Selecting a note also focuses the editor pane, so opening a note on mobile
  // (from the nav, a search hit, a wikilink, or a backlink) brings it into view.
  const selectNote = useCallback((path: string) => {
    setSelected(path);
    setMobilePane("editor");
    setMetadataOpen(false);
    // Opening another note gives up the caret a fresh note was asking for.
    setTitleFocusPath(null);
  }, []);

  const handleTitleFocusHandled = useCallback(() => setTitleFocusPath(null), []);
  const handleTitleSettled = useCallback(() => setTitleFallback(null), []);

  /**
   * Creates a top-level note and opens it for titling.
   *
   * The note lands in the workspace root, the metadata panel opens, and the
   * Title field takes the caret so a title can be typed straight away. The
   * note starts untitled on purpose — the empty Title field is where the user
   * writes one, and leaving it empty falls back to the day the note was made
   * (issue #15).
   */
  const createTopLevelNote = useCallback(async (): Promise<void> => {
    if (creatingNote.current) return;
    if (treeResult.state !== "ready") {
      throw new Error("The note tree is still loading — try again in a moment.");
    }
    creatingNote.current = true;
    try {
      const name = untitledNoteName(treeResult.tree.root);
      const day = dateKey(new Date());
      // The created/updated frontmatter carries the day it was made; the title
      // is left for the user (or for the date fallback).
      const content = `---\ncreated: ${day}\nupdated: ${day}\n---\n\n`;
      const created = await postNoteCreate("", name, fetchImpl, content);
      selectNote(created.path);
      // Selecting a note closes the metadata panel; a note being titled needs it.
      setMetadataOpen(true);
      setTitleFocusPath(created.path);
      setTitleFallback({ path: created.path, label: humanDateLabel(day) });
      reloadTree();
    } finally {
      creatingNote.current = false;
    }
  }, [fetchImpl, reloadTree, selectNote, treeResult]);

  // Journal calendar. The day → daily-note identity rule lives in
  // `@stout/core` (`core/journal`): a day is `journal/<YYYY-MM-DD>`. Picking a
  // day opens that note, creating it — and the `journal` folder that holds it —
  // when it does not exist yet. The folder and the day are created through the
  // ordinary note-mutation seam, so the daily note is a normal note: editable,
  // synced, and linkable like any other.
  const [journalToday] = useState(() => new Date());
  const [journalMonth, setJournalMonth] = useState(() => journalMonthStart(new Date()));
  const [journalKey, setJournalKey] = useState<string | null>(null);
  const [journalError, setJournalError] = useState<string | null>(null);
  // Days already being created, so a double click cannot create two notes.
  const journalPending = useRef(new Set<string>());
  // Day paths this session has created, so a re-pick before the tree reload
  // lands opens the existing note instead of posting a second create.
  const journalCreated = useRef(new Set<string>());

  const openJournalDay = useCallback(
    async (dateKey: string): Promise<void> => {
      setJournalKey(dateKey);
      setJournalError(null);
      if (journalPending.current.has(dateKey)) return;
      const root = treeResult.state === "ready" ? treeResult.tree.root : null;
      const path = journalNotePath(dateKey);
      if (journalCreated.current.has(path) || (root !== null && findNode(root, path) !== null)) {
        selectNote(path);
        return;
      }
      if (root === null) {
        // Without the tree we cannot tell whether the day already exists, so
        // asking the server to create it could duplicate an existing note.
        // Ask for a retry instead of guessing.
        setJournalError(
          treeResult.state === "error"
            ? "The note tree could not be loaded — the journal needs it to open a day."
            : "Loading notes — pick the day again in a moment.",
        );
        return;
      }
      journalPending.current.add(dateKey);
      try {
        let parent: string = JOURNAL_FOLDER;
        if (findNode(root, parent) === null) {
          const folder = await postNoteCreate("", parent, fetchImpl);
          parent = folder.path;
        }
        const created = await postNoteCreate(
          parent,
          dateKey,
          fetchImpl,
          journalNoteContent(dateKey),
        );
        journalCreated.current.add(created.path);
        selectNote(created.path);
        reloadTree();
      } catch (err: unknown) {
        // Another client (or an earlier session) may have created the day
        // already: the server rejects the duplicate, so open it instead.
        const message = err instanceof Error ? err.message : String(err);
        if (/already exists/u.test(message)) {
          journalCreated.current.add(path);
          selectNote(path);
          reloadTree();
        } else {
          setJournalError(message);
        }
      } finally {
        journalPending.current.delete(dateKey);
      }
    },
    [fetchImpl, reloadTree, selectNote, treeResult],
  );

  // Opening a daily note from anywhere else (the tree, a search hit, a wikilink)
  // highlights its day and scrolls the calendar to that month.
  useEffect(() => {
    if (selected === null) return;
    const prefix = `${JOURNAL_FOLDER}/`;
    if (!selected.startsWith(prefix)) return;
    const key = selected.slice(prefix.length);
    const parsed = parseJournalDateKey(key);
    if (parsed === null) return;
    setJournalKey(key);
    setJournalMonth((current) =>
      current.getFullYear() === parsed.year &&
      current.getMonth() === parsed.month - 1
        ? current
        : new Date(parsed.year, parsed.month - 1, 1),
    );
  }, [selected]);


  const resetRevealState = useCallback(() => {
    revealStateRef.current.impulses = 0;
    revealStateRef.current.delta = 0;
    revealStateRef.current.windowStart = 0;
  }, []);

  const activeFocusInsideMetadata = useCallback((): boolean => {
    if (!(document.activeElement instanceof HTMLElement)) return false;
    return document.activeElement.closest("#note-metadata-editor") !== null;
  }, []);

  const openByRevealEffort = useCallback(
    (upwardDelta: number, countImpulse: boolean) => {
      const now = Date.now();
      const state = revealStateRef.current;
      if (state.windowStart === 0 || now - state.windowStart > METADATA_REVEAL_WINDOW_MS) {
        state.windowStart = now;
        state.impulses = 0;
        state.delta = 0;
      }
      if (countImpulse) state.impulses += 1;
      state.delta += upwardDelta;
      if (
        state.impulses >= METADATA_REVEAL_MIN_WHEEL_IMPULSES ||
        state.delta >= METADATA_REVEAL_MIN_DELTA
      ) {
        setMetadataOpen(true);
        resetRevealState();
      }
    },
    [resetRevealState],
  );

  const onEditorScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      if (!metadataOpen) return;
      const scrollTop = event.currentTarget.scrollTop;
      if (scrollTop > METADATA_COLLAPSE_SCROLL_TOP && !activeFocusInsideMetadata()) {
        setMetadataOpen(false);
      }
    },
    [activeFocusInsideMetadata, metadataOpen],
  );

  const onEditorWheel = useCallback(
    (event: WheelEvent<HTMLDivElement>) => {
      const scrollTop = event.currentTarget.scrollTop;
      if (event.deltaY > 0) {
        resetRevealState();
        return;
      }
      if (scrollTop <= 1) {
        openByRevealEffort(Math.abs(event.deltaY), true);
      }
    },
    [openByRevealEffort, resetRevealState],
  );

  const onEditorTouchStart = useCallback((event: TouchEvent<HTMLDivElement>) => {
    const state = revealStateRef.current;
    state.lastTouchY = event.touches[0]?.clientY ?? 0;
    state.touchFromTop = event.currentTarget.scrollTop <= 1;
  }, []);

  const onEditorTouchMove = useCallback(
    (event: TouchEvent<HTMLDivElement>) => {
      const state = revealStateRef.current;
      if (!state.touchFromTop) return;
      const currentY = event.touches[0]?.clientY ?? state.lastTouchY;
      const pullDown = currentY - state.lastTouchY;
      state.lastTouchY = currentY;
      if (pullDown <= 0) {
        resetRevealState();
        return;
      }
      openByRevealEffort(pullDown, false);
    },
    [openByRevealEffort, resetRevealState],
  );

  // Non-blocking conflict notifications. The toast list lives here so a conflict
  // copy created by a background sync surfaces over the whole workspace without
  // interrupting the editor. `notify` is handed to the (optional) conflict source
  // once; "Open copy" navigates to the saved sibling via the same `selectNote`.
  const conflicts = useConflictNotifications();
  const notifyConflict = conflicts.notify;
  useEffect(() => {
    onConflicts?.(notifyConflict);
  }, [onConflicts, notifyConflict]);

  // Resolve `[[wikilinks]]` against the loaded tree, entirely client-side: build a
  // title index once per tree and hand the editor a resolver, the autocomplete
  // titles, and a navigate-to-note callback. Undefined until the tree is ready, so
  // links render as plain text during load.
  const wikiLinks = useMemo<WikiLinkContext | undefined>(() => {
    if (treeResult.state !== "ready") return undefined;
    const index = buildTitleIndex(treeResult.tree.root);
    return {
      titles: index.titles,
      resolve: (target) => resolveTitle(index, target),
      onNavigate: (path) => selectNote(path),
    };
  }, [treeResult, selectNote]);

  return (
    <div className="app-shell" data-mobile-pane={mobilePane}
      data-navigation={workspace.navigation} data-context={workspace.context} data-wide={workspace.wide}>
      <div className="workspace">
        <NavPanel
          treeResult={treeResult}
          selectedPath={selected}
          expanded={workspace.navigation}
          onToggle={() => toggleWorkspace("navigation")}
          onSelect={selectNote}
          onReload={reloadTree}
          onCreateTopLevel={createTopLevelNote}
          debounceMs={debounceMs}
          fetchImpl={fetchImpl}
        />
        <main
          className="panel panel--editor"
          data-testid="editor-panel"
          aria-label="Editor"
        >
          <div
            className="panel__scroll"
            onWheel={onEditorWheel}
            onScroll={onEditorScroll}
            onTouchStart={onEditorTouchStart}
            onTouchMove={onEditorTouchMove}
          >
            <NotePanel
              result={noteResult}
              treeResult={treeResult}
              onSelect={selectNote}
              Editor={Editor}
              debounceMs={debounceMs}
              wikiLinks={wikiLinks}
              fetchImpl={fetchImpl}
              wide={workspace.wide}
              onToggleWide={() => toggleWorkspace("wide")}
              metadataOpen={metadataOpen}
              onMetadataOpenChange={setMetadataOpen}
              titleFocusPath={titleFocusPath}
              titleFallback={titleFallback}
              onTitleFocusHandled={handleTitleFocusHandled}
              onTitleSettled={handleTitleSettled}
            />
          </div>
        </main>
        <UtilityPanel
          expanded={workspace.context}
          onToggle={() => toggleWorkspace("context")}
          selected={selected}
          noteResult={noteResult}
          treeResult={treeResult}
          linkGraph={linkGraph}
          onSelect={selectNote}
          health={health}
          journal={{
            month: journalMonth,
            today: journalToday,
            selectedKey: journalKey,
            error: journalError,
            onPick: (dateKey: string) => {
              void openJournalDay(dateKey);
            },
            onMonthChange: setJournalMonth,
          }}
        />
      </div>
      <MobileTabs pane={mobilePane} onPane={setMobilePane} />
      <ConflictToasts
        toasts={conflicts.toasts}
        onOpenCopy={selectNote}
        onDismiss={conflicts.dismiss}
      />
    </div>
  );
}
