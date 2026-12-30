# 20. Combined emphasis marks

- Status: Accepted
- Date: 2026-12-30
- Issue: #44 (Canonical Markdown: combined emphasis marks), #21 (Editor tooling)

## Context

ADR 0018 gave a run of text **at most one** emphasis mark: bold, italic,
strikethrough and highlight were mutually exclusive, and `code` won over all
of them. Two paths still put two marks on one run:

- **Bold + italic** — they were always combinable in the editor, and the
  canonical serializer kept the bold and dropped the italic. The italic was
  silently lost on save.
- **A shortcut layered on top of another mark** (Ctrl+B over strikethrough
  text) — the serializer kept one mark by a fixed precedence and dropped the
  other.

So the canonical grammar could not represent what the editor already allowed,
and the editor could only work around it by refusing to combine the marks.

## Decision

The emphasis marks **combine**. A run of text may carry more than one of them,
and the canonical grammar nests them:

| Content | Canonical Markdown |
| --- | --- |
| bold + italic | `**bold *italic***` or `***both***` |
| bold + strikethrough | `**~~both~~**` |
| strikethrough + highlight | `~~==both==~~` |

**The canonical nesting order** (outermost first) is the precedence ADR 0018
already fixed: `code`, then **bold**, **italic**, **strikethrough**,
**highlight**. `code` is the exception: it is exclusive and wins over every
emphasis mark, because a code span is literal text.

**The grammar** follows CommonMark's delimiter rule. A run of `*` may open or
close as bold (two characters) or as italic (one), and the characters it has
left over are used by the next opener or closer that needs them — which is
what makes `***both***` a run carrying two marks. A run may only open a span
when the text after it is not whitespace, and may only close one when the text
before it is not, so `* spaced *` stays literal text. `~~` and `==` always
use two characters. Code spans and wikilinks stay atomic: their content is
never re-interpreted.

**The canonical serializer** (`core/markdown`'s `serializeInline`) writes a
run the same way every time:

- the marks that cover the **whole** run wrap it, outermost first;
- a mark that covers only **part** of the run nests inside the ones that cover
  all of it (`**a *b* c**` — bold over the whole run, italic over the middle);
- two adjacent runs of the same format at the top level of a paragraph's
  content stay two runs, so a note that already reads `**one****two**` keeps
  its bytes; inside a mark they are merged, so the nested bytes stay
  unambiguous.

The output is deterministic: the same logical content always yields the same
bytes, and `serializeInline(parseInline(x))` is byte-stable.

**The editor** follows: the emphasis marks no longer exclude each other
(ProseMirror's `excludes` is dropped from the local strikethrough and
highlight marks), and the formatting toolbar no longer clears the other marks
before applying one. `code` still excludes every other mark, so a code span
is always literal text.

## Consequences

- Bold + italic survives a save/reload, and the toolbar shows both marks
  active on the selection.
- A shortcut layered on top of another mark no longer drops a format: the
  combination is written out canonically.
- Notes that use a single mark keep their exact bytes; no note is migrated or
  rewritten. The only canonicalization is that two adjacent runs of the same
  format *inside* another mark are merged into one run.
- `core/markdown`'s inline grammar is now a delimiter matcher rather than a
  flat regular expression, and the editor bridge serializes a whole run at
  once instead of one text node at a time.
- Underline and alignment are still not representable (they are not inline
  marks in canonical Markdown); they stay tracked on #21.

## Supersedes

The exclusivity rule in ADR 0018 ("the canonical grammar still carries at most
one emphasis mark per run") and the precedence rule in ADR 0016 ("the
serializer keeps bold and drops the italic") are superseded by this ADR.
