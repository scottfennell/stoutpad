/**
 * Additional emphasis marks: GFM
 * **strikethrough** (`~~struck text~~`) and Stout's **highlight** extension
 * (`==highlighted text==`) and underline (`++underlined text++`).
 *
 * They are local TipTap marks rather than new dependencies: the editor only
 * needs a tag to render and a parser rule for pasted HTML. The canonical
 * Markdown representation lives in `core/markdown` (`~~…~~`, `==…==`, `++…++`); this
 * module only teaches the editor about these formats.
 *
 * **Combination.** The emphasis marks combine (ADR 0020): a run of text may
 * carry more than one of them, so these marks do not exclude the others. The
 * canonical grammar writes the combination back out (`**~~both~~**`), so no
 * format is silently dropped on save. `code` still excludes every other mark
 * — a code span is literal text, so code always wins.
 */

import { Mark, mergeAttributes } from "@tiptap/core";

/** GFM strikethrough: `~~struck text~~`. */
export const Strikethrough = Mark.create({
  name: "strikethrough",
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
  parseHTML() {
    return [{ tag: "mark" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["mark", mergeAttributes(HTMLAttributes), 0];
  },
});

/** Stout's underline extension: `++underlined text++`. */
export const Underline = Mark.create({
  name: "underline",
  parseHTML() {
    return [{ tag: "u" }, { tag: "ins" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["u", mergeAttributes(HTMLAttributes), 0];
  },
});
