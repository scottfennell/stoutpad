/**
 * Note ordering: a user-defined sibling order persisted in the repository.
 *
 * Where `core/note-tree` decides *how* the tree is sorted and
 * `core/note-mutation` plans structural changes (create / rename / move), this
 * module owns the one mutation that changes a note's *position*: the reorder.
 *
 * **Where the order lives.** An `order:` frontmatter key on each note (e.g.
 * `order: 10`), read by the tree mapper next to the existing `title:`
 * override. Children sort by `order` first, then by title, then by path, so a
 * note without an `order` keeps today's alphabetical placement and a workspace
 * that never reordered anything looks exactly as it did before.
 *
 * **How a reorder is written.** One reorder writes the affected siblings'
 * `order` values in a **single commit** — one `NoteMutation` of in-place
 * `updates` — rather than N separate note saves. A note's content, title and
 * identity are not otherwise touched: only its `order:` frontmatter key
 * changes. The whole sibling group is renumbered (10, 20, 30, …) so the
 * stored order is always a clean sequence; a sibling whose `order` value
 * already matches is left byte-identical.
 *
 * The module is pure: the planner is a function of the current files, and only
 * the engine seam ({@link NoteOrderEngine}) touches Git.
 */

import {
  INDEX_FILE,
  buildNoteTree,
  type NoteFile,
  type NoteNode,
} from "./note-tree.js";
import { normalizeNotePath } from "./note-content.js";
import {
  parseMarkdown,
  serializeMarkdown,
  type Frontmatter,
} from "./markdown.js";
import {
  NoteMutationError,
  type NoteMutation,
  type NoteMutationPlan,
  type MutationUpdate,
} from "./note-mutation.js";

/** REST path of the note-order endpoint (`POST`). */
export const NOTE_ORDER_PATH = "/api/tree/order" as const;

/**
 * The step between consecutive sibling `order` values (10, 20, 30, …).
 *
 * Gaps leave room to insert a note later without renumbering every sibling,
 * while keeping the stored values short and readable.
 */
export const ORDER_STEP = 10;

/**
 * Request body of `POST /api/tree/order`.
 *
 * `order` is the parent's **complete** list of children in the desired order.
 * A partial list is rejected: the reorder writes every sibling's `order`
 * value, so the server needs the whole group to stay consistent.
 */
export interface NoteOrderRequest {
  /** Identity of the parent whose children are reordered (the root is `""`). */
  parent: string;
  /** The parent's children, in the desired order. */
  order: string[];
}

/** Response body of a successful `POST /api/tree/order`. */
export interface NoteOrderResponse {
  /** Identity of the reordered parent (the root is `""`). */
  parent: string;
  /** The parent's children, in the applied order. */
  order: string[];
}

/** A note file together with its current content. */
export interface NoteContentFile extends NoteFile {
  /** The note file's current UTF-8 content. */
  content: string;
}

/**
 * Set (or replace) a note's `order` frontmatter value, returning the note's
 * canonical Markdown.
 *
 * When the note already carries exactly this `order`, its bytes are returned
 * untouched — a reorder must not rewrite a note it did not need to change.
 */
export function setNoteOrder(markdown: string, order: number): string {
  const doc = parseMarkdown(markdown);
  if (doc.frontmatter?.order === order) return markdown;
  const frontmatter: Frontmatter = doc.frontmatter
    ? { ...doc.frontmatter, order }
    : { tags: [], order };
  return serializeMarkdown({ frontmatter, blocks: doc.blocks });
}

/**
 * Move a note one slot up or down among its siblings (the keyboard
 * equivalent of a drag).
 *
 * Pure: returns the parent's **complete** child list in the new order, or
 * `null` when the move is not possible — an unknown note, or one that is
 * already first (moving up) or last (moving down).
 */
export function moveSiblingOrder(
  siblings: string[],
  path: string,
  direction: "up" | "down",
): string[] | null {
  const from = siblings.indexOf(path);
  if (from === -1) return null;
  const to = direction === "up" ? from - 1 : from + 1;
  if (to < 0 || to >= siblings.length) return null;
  const next = [...siblings];
  next.splice(from, 1);
  next.splice(to, 0, path);
  return next;
}

/**
 * Plan the reorder of a parent's children.
 *
 * The plan is a single {@link NoteMutation} whose `updates` rewrite each
 * reorderable sibling's backing file with its new `order:` value, so the
 * commit carries the whole sibling group in one atomic change.
 *
 * Rejects (as a {@link NoteMutationError}, mapped to a 400 by the HTTP layer)
 * a parent that does not exist, a list with duplicates, a list containing a
 * note that is not a child of the parent, and a list that does not cover
 * every child.
 */
export function planReorderNotes(
  files: NoteContentFile[],
  parentPath: string,
  orderedPaths: string[],
): NoteMutationPlan {
  const parent = normalizeNotePath(parentPath);
  const root = buildNoteTree(files.map((file) => ({ path: file.path })));
  const parentNode = findNode(root, parent);
  if (parentNode === null) {
    throw new NoteMutationError(`parent note does not exist: ${parent}`);
  }

  const requested = orderedPaths.map(normalizeNotePath);
  if (new Set(requested).size !== requested.length) {
    throw new NoteMutationError("order contains duplicate notes");
  }
  const childIds = parentNode.children.map((child) => child.path);
  const strangers = requested.filter((id) => !childIds.includes(id));
  if (strangers.length > 0) {
    throw new NoteMutationError(
      `not a child of ${parent || "the workspace"}: ${strangers.join(", ")}`,
    );
  }
  if (requested.length !== childIds.length) {
    throw new NoteMutationError(
      `order must list every child of ${parent || "the workspace"}`,
    );
  }

  const contentByFile = new Map<string, string>();
  for (const file of files) contentByFile.set(file.path, file.content);

  const updates: MutationUpdate[] = [];
  let step = 0;
  for (const identity of requested) {
    const node = parentNode.children.find((child) => child.path === identity);
    // An implied parent (a directory with children but no `_index.md`) has no
    // backing file to stamp, so it keeps the alphabetical fallback.
    if (node === undefined || node.file === null) continue;
    const current = contentByFile.get(node.file);
    if (current === undefined) continue;
    step += ORDER_STEP;
    updates.push({ path: node.file, content: setNoteOrder(current, step) });
  }

  return {
    moves: [],
    creates: [],
    updates,
    removes: [],
    message: `Reorder notes under ${parent || "the workspace"}`,
    notePath: parent,
    file: parentNode.file ?? (parent === "" ? INDEX_FILE : `${parent}.md`),
  };
}

/**
 * The engine seam the reorder needs: read the note files and their content,
 * then apply the plan as one commit.
 *
 * A narrow extension of the create/rename/move seam — it adds the content
 * read, because a reorder rewrites existing bytes rather than moving files.
 */
export interface NoteOrderEngine {
  /** List the Markdown note files tracked in the working clone. */
  listNoteFiles(): Promise<NoteFile[]>;
  /** Read a note file's current UTF-8 content, or `null` when it is missing. */
  readNoteFile(path: string): Promise<string | null>;
  /** Apply the mutation's moves/creates/updates/removes as a single commit. */
  applyNoteMutation(mutation: NoteMutation): Promise<void>;
}

/**
 * Reorder a parent's children, persisting the new order in one commit.
 *
 * Reads the current files and their content, plans the rewrite (see
 * {@link planReorderNotes}), applies it as one atomic commit, and answers with
 * the applied order.
 */
export async function reorderNotes(
  engine: NoteOrderEngine,
  parentPath: string,
  orderedPaths: string[],
): Promise<NoteOrderResponse> {
  const files = await engine.listNoteFiles();
  const withContent = await Promise.all(
    files.map(async (file): Promise<NoteContentFile | null> => {
      const content = await engine.readNoteFile(file.path);
      return content === null ? null : { ...file, content };
    }),
  );
  const plan = planReorderNotes(
    withContent.filter((file): file is NoteContentFile => file !== null),
    parentPath,
    orderedPaths,
  );
  await engine.applyNoteMutation(plan);
  return { parent: plan.notePath, order: orderedPaths.map(normalizeNotePath) };
}

/** Depth-first lookup of a node by its tree identity. */
function findNode(node: NoteNode, path: string): NoteNode | null {
  if (node.path === path) return node;
  for (const child of node.children) {
    const found = findNode(child, path);
    if (found !== null) return found;
  }
  return null;
}
