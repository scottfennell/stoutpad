# 18. Emphasis marks: strikethrough and highlight

- Status: Accepted (the exclusivity rule is superseded by ADR 0020)
- Date: 2026-12-28
- Issue: #21 (Editor tooling — formatting toolbar, slice 2)

## Context

Issue #21 asks the editor to offer bold, italic, block type, alignment,
strikethrough, underline and highlighting. ADR 0016 shipped the first slice —
bold, italic and heading/paragraph — because those already round-trip through
the canonical Markdown grammar, and deliberately left alignment, underline and
highlighting out until they had a serialization decision.

Strikethrough and highlighting now have one.

## Decision

Two more emphasis marks join bold and italic:

- **Strikethrough** is written `~~struck text~~`. That is GFM, so the same
  bytes read as strikethrough on GitHub and in most Markdown tools.
- **Highlight** is written `==highlighted text==`. GFM has no highlight, so
  this is a Stout extension to the canonical grammar; `==` is the spelling
  note apps already use for it.

The canonical grammar still carries **at most one emphasis mark per run** of
text, and `code` still wins over every emphasis mark (a code span is literal
text). The two new marks are mutually exclusive with the others: applying one
clears the others on the same selection (ProseMirror's `excludes`), so a
format the reader asked for is never silently dropped by the toolbar.

Bold and italic keep the behaviour ADR 0016 shipped: they can be combined in
the editor, and the canonical grammar then keeps bold and drops the italic.
That pre-existing gap is not widened by this slice, and it is recorded as a
follow-up on #21.

`core/markdown` parses the two new forms into the same `InlineMark` model as
bold and italic. The editor bridge maps them onto two local TipTap marks
(`packages/ui/src/emphasis-marks.ts`) and serializes them back to `~~…~~` and
`==…==`. No dependency was added, and the block grammar is untouched.

Underline and alignment stay out of this slice and remain tracked on #21:

- **Underline** has no GFM form. The candidates (`<u>…</u>`, or a second
  extension syntax next to `==`) would either put raw HTML into the canonical
  bytes or widen the grammar; both need their own round-trip decision.
- **Alignment** is a paragraph attribute, not an inline mark. Canonical
  Markdown cannot express it without wrapping the paragraph in HTML or
  inventing a block-level syntax, so it is a separate slice rather than a
  toolbar button.

## Consequences

- The toolbar offers strikethrough and highlight beside bold and italic, with
  active states read straight from the editor.
- A run of text carries one emphasis mark, the canonical bytes of a note stay
  byte-stable, and the untouched regions of a note are unchanged.
- A keyboard shortcut layered on top of another emphasis mark (Ctrl+B over
  strikethrough text, say) is the one path that can put two marks on a run.
  The serializer then keeps a fixed precedence — code, bold, italic,
  strikethrough, highlight — so the saved note stays canonical; combining
  marks in the canonical grammar (bold *and* italic, bold *and* strikethrough)
  is tracked as a follow-up on #21.

## Superseded in part (2026-12-30)

ADR 0020 supersedes the exclusivity rule above: the emphasis marks now combine,
so a run may carry more than one of them and the canonical grammar nests them
(`**bold *italic***`, `***both***`). The precedence order is kept, but as the
canonical *nesting* order rather than a rule that drops a mark.
