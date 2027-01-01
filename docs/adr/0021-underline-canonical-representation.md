# 21. Underline canonical representation

- Status: Accepted
- Date: 2027-01-01
- Issue: #21 (Editor tooling)

## Context

The formatting toolbar needs underline that survives saving and reloading notes.
GFM has no underline syntax, and the canonical Markdown must remain free of raw
HTML.

## Decision

Underline uses the Stout extension `++text++`. Raw HTML such as `<u>text</u>`
is rejected as a canonical representation. Like the other emphasis marks,
underline combines with bold, italic, strikethrough and highlight (ADR 0020).
The canonical nesting order, outermost first, is bold, italic, strikethrough,
highlight, underline; code remains exclusive and wins over all marks. Existing
mark order remains unchanged. Delimiters follow the same flanking and whitespace
rules as the other emphasis marks.

The editor uses a local TipTap mark and a toolbar button, with no new dependency
or keyboard shortcut. Alignment remains outside this slice and tracked on #21.

## Consequences

Underline persists through Markdown and can be combined with existing marks.
Existing notes do not require migration; literal `++` remains text unless it
forms a valid pair of delimiters. This extends Stout's Markdown grammar beyond
CommonMark and GFM, like highlight.
