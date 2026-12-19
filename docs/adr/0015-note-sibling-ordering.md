# 15. User-defined sibling order in the note tree

- Status: Accepted
- Date: 2026-12-19
- Issue: #33 (Drag-and-drop ordering for notes in the note browser — slice 2 of #18)

## Context

Issue #18 asks for two things in the note browser: collapsible branches and
**drag-and-drop ordering**. The collapsible half shipped as a view preference
over ADR 0001's tree; ordering is different in kind. A collapse is a
**view-only preference** (a `localStorage` flag), but a user-defined order has
to be **persisted** so it survives a reload and follows the notes across
devices. Since Stout's notes live in a git repository that is the single source
of truth (ADR 0001), the order has to be repository state — not browser state,
not a side table.

That forces three decisions the rest of the app depends on:

1. **Where the order lives** in a note's bytes, in a way that does not disturb
   identity, title or the canonical Markdown round-trip (ADR 0003, ADR 0007).
2. **How a reorder is written** — one user action must not become N commits
   (the mutation seam is one atomic commit per mutation, ADR 0005).
3. **How the tree reads the order** without changing what an untouched
   workspace looks like.

## Decision

### The order lives in an `order` frontmatter key

- A note's sibling position is an optional integer `order` frontmatter key
  (`order: 10`), parsed by `core/markdown` into `Frontmatter.order`. A
  non-integer value is kept verbatim in `extra`, so it still round-trips.
- `core/note-tree` reads it next to the existing `title` override
  (`NoteFile.order` → `NoteNode.order`) and sorts a node's **children** by
  `order` first, then by title, then by path. A note **without** an `order`
  keeps today's alphabetical placement, and a sibling with an explicit order
  sorts ahead of the unordered ones.
- **Nothing else changes.** A note's identity (ADR 0001), its wikilink title
  (ADR 0006), its content and its title are untouched; only the new key is
  added. A note that never took part in a reorder is byte-identical to before,
  and its frontmatter round-trips unchanged.
- The canonical frontmatter key order gains `order` between `updated` and the
  sorted `extra` keys (an amendment to ADR 0007's fixed key order).

### One reorder is one commit (`core/note-order`)

- A new pure module `core/note-order` owns the one mutation that changes a
  note's *position*: `planReorderNotes` (pure) and `reorderNotes` (over a
  narrow `NoteOrderEngine` seam).
- The plan is a single `NoteMutation` carrying **in-place `updates`** — the
  mutation seam gains an `updates` list (files rewritten at the same path,
  alongside the existing `moves`/`creates`/`removes`), so the whole sibling
  group is rewritten in **one commit**. A note's content, title and identity
  are not otherwise touched.
- The sibling group is renumbered `10, 20, 30, …` (`ORDER_STEP`), so the
  stored order is always a clean sequence with room to insert later. A note
  whose `order` value already matches is left byte-identical.
- The server exposes `POST /api/tree/order` (`NOTE_ORDER_PATH`), with the
  parent's **complete** child list in the desired order in the body. A partial
  list, a duplicate, a stranger, or an unknown parent is a `400`
  (`NoteMutationError`); the endpoint is mounted only when a reorderer is
  injected, mirroring the create/rename/move routes.
- An **implied parent** (a directory with children but no `_index.md`) has no
  backing file to stamp, so it keeps the alphabetical fallback.

### Drag, keyboard, and the boundaries between them

- The left navigation panel's tree row is the drag handle; a drag only accepts
  a drop on a **sibling** of the dragged note, so a reorder stays inside one
  parent. Changing a note's parent remains the explicit **move** affordance.
- The **keyboard equivalent** is required: `Alt` + `ArrowUp` / `ArrowDown` on
  the focused note moves it one slot among its siblings, with the same
  persisted result. The pure maths lives in `core/note-order`'s
  `moveSiblingOrder`, shared by the UI, so it is unit-testable off-DOM.
- Dragging never competes with note selection, the per-node
  create/rename/move actions, or wikilink navigation: the drop target is the
  row, while those actions stay on their own controls.
- The offline (browser) runtime answers the reorder endpoint with a graceful
  `501`, like the other note mutations, until the browser engine grows the
  seam (ADR 0011).

## Consequences

- **The order is repo state**, so it syncs across devices with everything
  else and survives a reload — criterion #3 of the issue is satisfied by
  construction, not by extra machinery.
- **The tree mapper stays pure and deterministic.** Sorting is a total order
  (order → title → path), so the same file set always renders the same tree.
- **Renaming, moving or deleting a note does not lose its siblings' order.**
  A rename or move carries the file's frontmatter with it, and a delete leaves
  a gap in the sequence (not a dangling value); the next reorder renumbers
  the group.
- **One action, one commit.** A drag of three siblings rewrites three files
  in a single `main` commit, so there is no partial state where half the
  siblings moved.
- **The `order` key is a reserved frontmatter name.** A user who writes
  `order:` by hand gets a real integer sort key; the value is renumbered by
  the next reorder.
- **The offline PWA cannot reorder yet** (a `501`), the same limitation the
  other note mutations carry.
