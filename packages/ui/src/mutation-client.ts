/**
 * Browser side of the note-mutation seam (create / rename / move / reorder).
 *
 * Thin HTTP adapters over the mutation endpoints, mirroring how
 * {@link postNoteSync} wraps the sync endpoint. Each posts its request and
 * returns the affected note's new identity so the caller can reselect it after
 * the tree reloads. The structural transitions (leaf↔parent promotion/collapse,
 * whole-subtree move) all live server-side in `core/note-mutation`; the client
 * just names the operation.
 *
 * A non-2xx response is surfaced as an `Error` carrying the server's message
 * (the API returns `{ error }` for a rejected mutation), so the UI can show why
 * a name was duplicate/invalid rather than failing silently.
 *
 * See `docs/adr/0005-note-mutations-and-leaf-parent-transition.md`.
 */

import {
  NOTE_CREATE_PATH,
  NOTE_MOVE_PATH,
  NOTE_ORDER_PATH,
  NOTE_RENAME_PATH,
  type NoteCreateRequest,
  type NoteMoveRequest,
  type NoteMutationResponse,
  type NoteOrderRequest,
  type NoteOrderResponse,
  type NoteRenameRequest,
} from "@stout/core";

/** POST a mutation request and return its response, throwing the server error message on failure. */
async function postMutation<T>(
  path: string,
  body: NoteCreateRequest | NoteRenameRequest | NoteMoveRequest | NoteOrderRequest,
  fetchImpl: typeof fetch,
): Promise<T> {
  const res = await fetchImpl(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const message = await errorMessage(res);
    throw new Error(message);
  }
  return (await res.json()) as T;
}

/** Best-effort extraction of the server's `{ error }` message (falls back to the status). */
async function errorMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: unknown };
    if (typeof body.error === "string") return body.error;
  } catch {
    // Non-JSON body; fall through to the status line.
  }
  return `HTTP ${res.status}`;
}

/**
 * Create a new leaf note named `name` under `parent` (root is `""`). The
 * optional `content` seeds the note's Markdown; omitted, the server writes its
 * default `# <title>` body.
 */
export function postNoteCreate(
  parent: string,
  name: string,
  fetchImpl: typeof fetch = fetch,
  content?: string,
): Promise<NoteMutationResponse> {
  const body: NoteCreateRequest =
    content === undefined ? { parent, name } : { parent, name, content };
  return postMutation<NoteMutationResponse>(NOTE_CREATE_PATH, body, fetchImpl);
}

/** Rename the note at `path` in place (whole subtree for a parent). */
export function postNoteRename(
  path: string,
  name: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NoteMutationResponse> {
  return postMutation<NoteMutationResponse>(NOTE_RENAME_PATH, { path, name }, fetchImpl);
}

/** Move the note at `path` under `parent` (root is `""`). */
export function postNoteMove(
  path: string,
  parent: string,
  fetchImpl: typeof fetch = fetch,
): Promise<NoteMutationResponse> {
  return postMutation<NoteMutationResponse>(NOTE_MOVE_PATH, { path, parent }, fetchImpl);
}

/**
 * Reorder a parent's children, persisting the new sibling order in one
 * commit. The `order` is the parent's **complete** list of children in the
 * desired order, as currently shown by the tree; the server rejects a
 * partial list.
 */
export function postNoteOrder(
  parent: string,
  order: string[],
  fetchImpl: typeof fetch = fetch,
): Promise<NoteOrderResponse> {
  return postMutation<NoteOrderResponse>(
    NOTE_ORDER_PATH,
    { parent, order } satisfies NoteOrderRequest,
    fetchImpl,
  );
}
