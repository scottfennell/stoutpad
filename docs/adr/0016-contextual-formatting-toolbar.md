# 16. Contextual formatting toolbar

- Status: Accepted
- Date: 2026-12-21
- Issue: #21 (Contextual formatting toolbar slice)

## Context

Issue #21 asks for editor controls to change blocks and a popup for text
formatting. The editor seam (ADR 0002) derives its document from canonical
Markdown (ADR 0003), so controls must preserve formats in that grammar.

## Decision

Show a contextual toolbar over the existing Editor seam when editable text is
selected. It offers bold, italic, paragraph and H1–H3, which already round-trip
canonically. It adds no grammar to `@stout/core` and no dependency; it reuses
the existing TipTap commands. Active states reflect the selection. Mouse
activation preserves focus and selection; Alt+F10 focuses the toolbar when it
is visible, otherwise it retains access to table controls.

Alignment, underline and highlighting are excluded: they are not GFM and need a
serialization decision before they can be offered. Table and image block controls
belong to the linked table work (ADR 0014) and are not duplicated here. These
remaining capabilities stay tracked on #21.

**Update (2026-12-28, ADR 0018):** strikethrough (`~~…~~`) and highlight
(`==…==`) have since been given their serialization decision and joined the
toolbar. Underline and alignment remain excluded for the reasons recorded in
ADR 0018.

Inside a table cell the toolbar does not appear at all: a cell holds one
paragraph, so the block-type commands do not apply there, and the table's own
row/column/header controls (ADR 0014) remain the contextual affordance. Alt+F10
therefore still reaches the table controls from inside a table.

## Consequences

- The toolbar is a UI affordance, not a new storage format or API.
- Edits use the existing canonical serializer; untouched regions of canonical
  notes retain identical bytes.
- Keyboard and pointer users can format a selection without losing it.
- The toolbar adds no state of its own: the active states are read straight from
  the editor, so they cannot drift from the document.
