# 19. Contextual image controls

- Status: Accepted
- Date: 2026-12-29
- Issue: #43 (Editor image controls)

## Context

Standalone images render in the editor but need controls to change their
text description or remove the block. The editor must retain canonical Markdown
and the existing save path (ADR 0002 and ADR 0003).

## Decision

Selecting an image node reveals a contextual strip with a labelled alt-text
input and a delete button. Alt+F10 focuses the input, following the table and
formatting controls (ADR 0014 and ADR 0016). The strip is absent for text and
table selections and in read-only mode. Deleting the last block leaves an empty
paragraph so the editor document remains valid.

The image's existing `![alt](assets/x.png)` representation stores the edited
alt text; untouched canonical blocks keep their bytes. The existing image
bridge does not parse `]` in alt text, so the control rejects that character
with feedback rather than saving an image that cannot reload. A `)` is allowed
in alt text; the existing path syntax cannot contain `)`.

Width is excluded: canonical Markdown has no representation for display width.
Adding a representation requires a separate format decision. Image resizing,
upload changes, and changes to the Markdown grammar are out of scope.

## Consequences

- Image edits use the existing autosave and serialization path without an API,
  storage change, or dependency.
- Bridge and editor tests cover round-trips, adjacent content, and deletion.
