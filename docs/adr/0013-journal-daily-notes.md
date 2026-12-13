# 13. Journal daily notes

- Status: Accepted
- Date: 2026-12-12
- Issue: #19 (Add journal notes)
- Updated: 2026-12-13 — issue #28 (mark the days that already have a note)

## Context

Users want a journal: a calendar where picking a day opens that day's note,
creating it when it does not exist yet. The acceptance criteria are:

- picking a day opens the daily note for **that** date (the selected date, not
  necessarily today), creating it first if needed;
- picking the same day again opens the **same** note and never creates a
  duplicate;
- content survives editing, save/reload, and returning to the date later;
- existing notes and metadata are untouched;
- the desktop browser is the primary target, and the same shared UI serves the
  Electron shell and the offline PWA — **no runtime fork**.

The existing seams already do almost all of the work: a daily note is just a
note, so creating, editing, autosaving, linking, and searching it need nothing
new. What was missing was an **identity rule** (which note is "December 11"?), a
calendar to drive it, and a readable starting body.

## Decision

### Date → note identity rule (`core/journal`)

- A daily note is the leaf `journal/<YYYY-MM-DD>` (backing file
  `journal/<YYYY-MM-DD>.md`). The rule is the pure `journalNotePath(dateKey)`; the
  same key always maps to the same note, which is what makes "no duplicates" a
  property of the identity rather than of bookkeeping.
- The day key is the calendar day in the user's **local time zone**
  (`journalDateKey` reads `getFullYear/getMonth/getDate`, never UTC). A journal day
  is the day the user lives in: "today" matches the date the calendar shows, and
  a note written at 23:30 local belongs to that day. This is the default and it is
  **reversible**: the rule is isolated in one function and the key format is
  unchanged by a different zone policy, so switching to a configured zone (or UTC)
  only changes which `Date` fields are read. Existing notes keep their identity.
- The file name stays ISO-shaped so daily notes sort chronologically in the tree.
- The pure module also owns the Monday-first 42-cell month grid
  (`buildJournalMonth`) so the calendar never changes height and is testable
  without a DOM. It has no clock; callers pass `today`.

### Location and on-demand folder creation

Daily notes live under a `journal` folder note. Nothing is created until a day is
picked: the first pick creates `journal` (a normal leaf, through the ordinary
create mutation) and then the day beneath it, which **promotes** `journal` to a
parent via the ADR 0005 leaf→parent transition. A repository that never uses the
journal is unchanged. The folder is created only when the tree does not already
contain it, so an existing `journal` note (and its content) is preserved.

### No-duplicate strategy

Three layers, cheapest first:

1. If the loaded tree already contains `journal/<key>`, just open it — no request.
2. While a create for a day is in flight a pending-set guard drops repeat picks,
   and a session-level set of created paths opens (instead of re-creating) a day
   that was created before the tree reload landed.
3. The server is the real backstop: creating an identity that exists is rejected
   (`a note already exists at …`, a 400 `NoteMutationError`). The UI treats that
   rejection as "someone else created it" and opens the note rather than showing
   an error — which also covers two clients racing on the same day.

### Optional create `content`

`NoteCreateRequest` gains an optional `content?: string`, passed through
`POST /api/note/create` to the planner option that already existed
(`planCreateNote(..., { content })`). When omitted, behavior is byte-identical to
before (`# <derived title>`). A non-string `content` is a 400. The create request
is the only seam extended; there is no journal-specific endpoint.

The UI creates a daily note with `journalNoteContent(key)`:

```
---
title: December 11, 2026
created: 2026-12-11
updated: 2026-12-11
---

# December 11, 2026
```

Without it the note would read `# 2026 12 11` (the file-name-derived title). The
text is written in the canonical serializer's key order, so it round-trips
byte-identically through `canonicalizeMarkdown` (a unit test pins this) — the
first autosave does not rewrite it. The frontmatter `title` (ADR 0007) also makes
the tree show "December 11, 2026".

### Calendar accessibility

`JournalCalendar` lives in the contextual utilities panel, **above** the "Open a
note to see its context." empty state, so it works with no note selected. It is a
`<section aria-label="Journal">` with a visible "Journal" heading. Every day is a
real `<button type="button">` whose accessible name is the full date ("December
11, 2026"); the numeral is visual only. Today carries `aria-current="date"`, the
selected day `aria-pressed="true"`, and days from adjacent months are dimmed but
remain operable. Previous/next month are labelled buttons, and the month title is
an `aria-live="polite"` region. Opening a daily note from elsewhere (tree, search,
wikilink) highlights its day and scrolls the calendar to its month.

### Marking the days that have notes (issue #28)

The calendar reads the **already-loaded** note tree and marks the days that
already have a daily note:

- The marker rule is the identity rule itself: a day is marked when the tree
  holds `journal/<YYYY-MM-DD>` — exactly the note that picking that day would
  open. The pure `journalMarkedDays(root)` in `core/journal` walks the tree
  and returns those day keys; the `journal` folder itself and any note under
  it that is not a day key are not markers.
- **No extra request and no new endpoint.** The tree is already fetched by
  `useTree` and refetched after a mutation, so the markers follow the tree as
  it changes — a day created through the calendar is marked as soon as the
  reload lands, with no page reload.
- The marked state is **never colour alone**: a marked day carries a dot under
  the number (plus a soft tint) and an `aria-description="Has a note"`, so
  assistive technology reads it out. Today (`aria-current="date"`) and the
  selected day (`aria-pressed`) keep their own, distinct treatments, and a
  marked day stays operable like any other day.

## Consequences

- **No runtime fork.** The calendar is plain React over the existing injectable
  `fetch` seam, so the server-backed web app, Electron, and the PWA share it. The
  offline browser adapter still answers note mutations with `501`, so creating a
  *new* day offline fails with a visible message there until that adapter grows
  mutations; opening existing days works.
- **Local-time default has a cost.** A user who travels across zones can see
  "today" move; the same instant maps to different days on different devices.
  Notes already created keep their identity, so nothing is lost or renamed.
- **Folder creation is two commits** on a first pick (`journal`, then the day).
  Each is a normal atomic mutation; a failure between them leaves a valid
  `journal` note and a retry creates only the day.
- **Not covered:** weekly/monthly notes and templates beyond the seeded body.
  (Per-day indicators of which days have notes were added afterwards — see the
  "Marking the days that have notes" section above.)
