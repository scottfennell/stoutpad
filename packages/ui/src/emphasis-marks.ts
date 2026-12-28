/**
 * The two emphasis marks issue #21 asked for beyond bold and italic: GFM
 * **strikethrough** (`~~struck text~~`) and Stout's **highlight** extension
 * (`==highlighted text==`).
 *
 * They are local TipTap marks rather than new dependencies: the editor only
 * needs a tag to render, a parser rule for pasted HTML, and the exclusivity
 * rules below. The canonical Markdown representation lives in `core/markdown`
 * (`~~…~~`, `==…==`); this module only teaches the editor about the two new
 * formats.
 *
 * **Exclusivity.** The canonical grammar gives a run of text at most one
 * emphasis mark (ADR 0018). ProseMirror's `excludes` implements that: adding
 * one of these marks removes the other emphasis marks from the same range, so
 * a format is never silently dropped. `code` is deliberately *not* excluded:
 * a code span excludes every other mark, so code always wins.
 */

import { Mark, mergeAttributes } from "@tiptap/core";

/** GFM strikethrough: `~~struck text~~`. */
export const Strikethrough = Mark.create({
  name: "strikethrough",
  // Space-separated mark names (ProseMirror `MarkSpec.excludes`).
  excludes: "bold italic highlight",
  parseHTML() {
    return [{ tag: "s" }, { tag: "del" }, { tag: "strike" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["s", mergeAttributes(HTMLAttributes), 0];
  },
});

/** Stout's highlight extension: `==highlighted text==`. */
export const Highlight = Mark.create({
  name: "highlight",
  excludes: "bold italic strikethrough",
  parseHTML() {
    return [{ tag: "mark" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes), 0];
  },
});
