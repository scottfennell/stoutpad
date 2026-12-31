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

**The grammar** uses a delimiter stack with CommonMark's left- and
right-flanking tests and rule of three for `*`. A closer searches backward for
a compatible opener; it consumes two stars when both have at least two left,
otherwise one. `~~` and `==` pair in twos. Unmatched characters remain text.
Stout deliberately permits a closer after whitespace for existing notes such
as `**hello **`, and splits the middle run in `**one****two**` so those two
existing spans retain their bytes. Wikilinks and code contents are atomic.

**The serializer** nests marks covering a whole run around those covering a
part. It verifies the output by reading it back and comparing text and marks
character by character, as well as checking the resulting bytes are stable.
Adjacent equal spans are first kept separate, then joined if their delimiters
would be ambiguous. Other ambiguous shapes fall back to the highest-precedence
mark on each span; if even that cannot be read back, formatting is dropped and
the text is escaped. This deterministic fallback prevents punctuation from
becoming note content when the requested overlap cannot be represented safely.
It can also discard formatting for a representable shape the writer cannot yet
encode; the read-back check is the boundary, not a claim of impossibility.

A marked boundary space stays marked: Stout reads trailing whitespace inside
legacy delimiters, and writes an escaped space at the start or at nested ending
boundaries where necessary. This escaped-space convention is a Stout extension
to CommonMark. Literal delimiter characters are escaped only when the plain
text would otherwise be read back as a delimiter, so a note that already
contains a `*` or an `=` keeps its exact bytes. Code uses a backtick
fence one character longer than its longest internal backtick run, with a
padding space on both sides when needed to distinguish fence and content.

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
  rewritten. Ambiguous formatting may be reduced by the verified fallback described above.
- `core/markdown`'s inline grammar is now a delimiter matcher rather than a
  flat regular expression, and the editor bridge serializes a whole run at
  once instead of one text node at a time.
- Underline and alignment are still not representable (they are not inline
  marks in canonical Markdown); they stay tracked on #21.

## Supersedes

The exclusivity rule in ADR 0018 ("the canonical grammar still carries at most
one emphasis mark per run") and the precedence rule in ADR 0016 ("the
serializer keeps bold and drops the italic") are superseded by this ADR.
