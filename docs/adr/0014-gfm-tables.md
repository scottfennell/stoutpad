# 14. GFM tables in canonical Markdown and the editor

- Status: Accepted
- Date: 2026-12-15
- Issue: #20 (Add table support)

## Context

Tables need editable cells and practical row/column operations while remaining
portable Markdown. ADR 0002 keeps the editor behind the Markdown seam; ADR 0003
requires deterministic, idempotent serialization. A rich table model must not
silently lose content when saved as a pipe table.

## Decision

### Canonical representation (`core/markdown`, pure)

- Add a `table` block with `header: string[]`, `rows: string[][]`, and one
  `TableAlign` per column (`none`, `left`, `center`, `right`). Cells contain raw
  inline Markdown, consistent with headings and list items.
- Recognize a header containing an unescaped pipe followed by a matching-width
  delimiter row of colon/dash cells (at least one dash). Outer pipes are optional
  on input. A header-only table is valid. Blank lines and other block starts end
  the body; multi-column body rows require a pipe.
- Serialize outer pipes and one space around every cell, a delimiter row using
  `---` / `:---` / `:---:` / `---:`, one blank line between blocks, and one final
  newline. Cell newlines become spaces; surrounding cell whitespace is trimmed.
- Decode the table escaping layer (`\|` → literal pipe) before parsing inline
  Markdown; encode pipes exactly once on output, including inside code and
  wikilinks. Other backslashes remain raw inline Markdown, including in code
  spans where they are literal. This matches GFM's pipe unescaping behavior.
- Pad missing cells. Expand the header/alignment with empty/unaligned columns
  for surplus body cells, preserving content instead of dropping it as GFM
  renderers commonly do. Mismatched header/delimiter widths remain prose.
- Wikilink extraction scans decoded table cells so escaped alias separators
  continue to resolve in the link graph.
- Search chunking includes table headers and body cells, using the same inline
  text projection as other blocks.

### Editor bridge and operations (`packages/ui`)

- Map tables to `table` → `tableRow` → `tableHeader`/`tableCell`, with a paragraph
  of inline nodes per cell. The maintained TipTap table, row, cell, and header
  packages use `~3.26.1` to match the installed TipTap core/React minor version.
  Their native `align` attribute carries column alignment in JSON and HTML.
- Register the extensions in the shared editor, keeping browser and Electron
  identical. Offer Insert table plus contextual Add row, Add column, Delete row,
  Delete column, and Toggle header row buttons. Native Tab/Shift+Tab navigate
  cells (Tab from the last cell adds a row); Alt+F10 focuses table controls so
  the keyboard can reach them without leaving the table selection.
- GFM requires a header. A headerless editor table is stored with an empty GFM
  header above **all** its data rows. On load, a completely empty header above
  body rows is treated as this structural header and omitted from the editable
  view. This means an intentionally blank GFM header is displayed headerless;
  no cell text is dropped. A header-only empty table retains its editable row.
  Toggling a non-empty first row back on promotes that row to the header.
- Restrict table transactions to one paragraph per cell with the existing
  supported inline marks (bold, italic, or code, one mark per text run).
  Unsupported rich blocks, combined/other marks, merged cells, nested tables,
  and header columns/mixed header rows are rejected with visible feedback.
  Unsupported Markdown inline syntax stays literal via the existing bridge.
  No merge, resize, or rich-block controls are offered. New rows inherit
  column alignment so deleting an older row does not erase it.
- Technical Umber tokens style borders, headers, controls, focus, and cell
  selections. A `tableWrapper` scrolls horizontally within the editor, containing
  wide tables in the single-column mobile layout.

## Consequences

- Tables use the existing save/autosave contracts and canonicalization pipeline;
  no storage, server, or per-runtime API is added.
- Core and bridge tests cover parsing, serialization, escaping, alignment, empty
  cells, adjacency, save/reload, and idempotence. Editor tests exercise actual
  extension commands through the controls, cell edits, keyboard navigation,
  header toggling/reload, and explicit rejection of unsupported formatting.
- GFM does not represent merged cells, rich cell blocks, arbitrary per-cell
  alignment, or column widths. Those capabilities need a separate format
  decision. Headerless display uses the empty-header convention above rather
  than adding nonportable metadata to Markdown.
