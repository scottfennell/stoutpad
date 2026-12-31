import { describe, expect, it } from "vitest";
import type { JSONContent } from "@tiptap/core";
import {
  filterTitles,
  markdownToTipTapDoc,
  scanWikiLinks,
  tipTapDocToMarkdown,
  wikiLinkQuery,
} from "./editor.js";

const SAMPLE = `# Shopping

Things to **buy** today:

- [x] Milk
- [ ] Eggs

## Notes

- Organic only
`;

describe("markdownToTipTapDoc", () => {
  it("maps headings, formatted prose, and checkboxes to ProseMirror nodes", () => {
    const doc = markdownToTipTapDoc(SAMPLE);

    expect(doc.type).toBe("doc");
    const types = (doc.content ?? []).map((node) => node.type);
    expect(types).toEqual([
      "heading",
      "paragraph",
      "taskList",
      "heading",
      "bulletList",
    ]);

    // The checkbox list keeps each item's checked state as a node attribute.
    const taskList = (doc.content ?? []).find((n) => n.type === "taskList");
    expect((taskList?.content ?? []).map((item) => item.attrs?.checked)).toEqual([
      true,
      false,
    ]);

    // Inline bold becomes a marked text node.
    const paragraph = (doc.content ?? []).find((n) => n.type === "paragraph");
    const bold = (paragraph?.content ?? []).find((n) =>
      (n.marks ?? []).some((mark) => mark.type === "bold"),
    );
    expect(bold?.text).toBe("buy");
  });

  it("maps strikethrough and highlight to their editor marks", () => {
    const doc = markdownToTipTapDoc("~~gone~~ and ==kept==\n");
    const paragraph = doc.content?.[0];
    const marks = (paragraph?.content ?? []).map((node) =>
      (node.marks ?? []).map((mark) => mark.type));
    expect(marks).toEqual([["strikethrough"], [], ["highlight"]]);
  });

  it("maps a combined run to a text node carrying both marks", () => {
    const doc = markdownToTipTapDoc("**bold *italic***\n");
    const paragraph = doc.content?.[0];
    expect((paragraph?.content ?? []).map((node) => ({
      text: node.text,
      marks: (node.marks ?? []).map((mark) => mark.type),
    }))).toEqual([
      { text: "bold ", marks: ["bold"] },
      { text: "italic", marks: ["bold", "italic"] },
    ]);
  });

  it("never produces empty text nodes (a paragraph with no text has no content)", () => {
    const doc = markdownToTipTapDoc("\n\n");
    expect(doc.content).toEqual([{ type: "paragraph" }]);
  });
});

describe("tipTapDocToMarkdown round-trip", () => {
  it("round-trips strikethrough and highlight through the canonical Markdown", () => {
    const markdown = "~~gone~~ and ==kept==\n";
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(markdown))).toBe(markdown);
  });

  it("round-trips combined emphasis marks through the canonical Markdown", () => {
    for (const markdown of [
      "**bold *italic***\n",
      "***both***\n",
      "**~~both~~**\n",
      "~~==both==~~\n",
      "**a *b* c**\n",
    ]) {
      expect(tipTapDocToMarkdown(markdownToTipTapDoc(markdown))).toBe(markdown);
    }
  });

  it("serializes a node that carries two marks as one nested run", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [{
        type: "paragraph",
        content: [{
          type: "text",
          text: "both",
          marks: [{ type: "bold" }, { type: "italic" }],
        }],
      }],
    };
    expect(tipTapDocToMarkdown(doc)).toBe("***both***\n");
  });

  it("serializes a parsed doc back to equivalent Markdown", () => {
    const markdown = tipTapDocToMarkdown(markdownToTipTapDoc(SAMPLE));
    expect(markdown).toBe(SAMPLE);
  });

  it("renders checkbox state as GFM task syntax", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "taskList",
          content: [
            {
              type: "taskItem",
              attrs: { checked: true },
              content: [{ type: "paragraph", content: [{ type: "text", text: "ship" }] }],
            },
          ],
        },
      ],
    };
    expect(tipTapDocToMarkdown(doc)).toBe("- [x] ship\n");
  });

  it("round-trips fenced code blocks with a language tag", () => {
    const markdown = "```mermaid\ngraph TD\n  A --> B\n```\n";
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(markdown))).toBe(markdown);
  });

  it("serializes a codeBlock node canonically", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [
        {
          type: "codeBlock",
          attrs: { language: "ts" },
          content: [{ type: "text", text: "const x = 1;" }],
        },
      ],
    };
    expect(tipTapDocToMarkdown(doc)).toBe("```ts\nconst x = 1;\n```\n");
  });
});

describe("image bridge", () => {
  it("maps a standalone image paragraph to an image node with a hosted src", () => {
    const doc = markdownToTipTapDoc("![Logo](assets/logo.png)\n");
    // The stored repo-relative path becomes the server's hosted URL for display.
    expect(doc.content).toEqual([
      { type: "image", attrs: { src: "/assets/logo.png", alt: "Logo" } },
    ]);
  });

  it("serializes an image node back to its repo-relative Markdown", () => {
    const doc: JSONContent = {
      type: "doc",
      content: [{ type: "image", attrs: { src: "/assets/logo.png", alt: "Logo" } }],
    };
    expect(tipTapDocToMarkdown(doc)).toBe("![Logo](assets/logo.png)\n");
  });

  it("round-trips a note with an embedded image", () => {
    const markdown = "# Title\n\n![Diagram](assets/diagram.png)\n";
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(markdown))).toBe(markdown);
  });

  it("preserves surrounding canonical bytes when changing or deleting an image", () => {
    const markdown = "# Title\n\n![old](assets/x.png)\n\nAfter **text**.\n";
    const doc = markdownToTipTapDoc(markdown);
    expect(tipTapDocToMarkdown(doc)).toBe(markdown);
    doc.content![1].attrs!.alt = "new alt";
    const edited = "# Title\n\n![new alt](assets/x.png)\n\nAfter **text**.\n";
    expect(tipTapDocToMarkdown(doc)).toBe(edited);
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(edited))).toBe(edited);
    doc.content!.splice(1, 1);
    expect(tipTapDocToMarkdown(doc)).toBe("# Title\n\nAfter **text**.\n");
  });

  it("leaves an external image URL untranslated", () => {
    const doc = markdownToTipTapDoc("![x](https://example.com/x.png)\n");
    expect(doc.content).toEqual([
      { type: "image", attrs: { src: "https://example.com/x.png", alt: "x" } },
    ]);
    expect(tipTapDocToMarkdown(doc)).toBe("![x](https://example.com/x.png)\n");
  });

  it("treats text mixed with an image as ordinary prose, not an image node", () => {
    const doc = markdownToTipTapDoc("see ![x](assets/x.png) here\n");
    expect(doc.content?.[0]?.type).toBe("paragraph");
  });
});

describe("wikiLinkQuery", () => {
  it("returns the text typed after the nearest unclosed [[", () => {
    expect(wikiLinkQuery("see [[Pro")).toBe("Pro");
    expect(wikiLinkQuery("[[Note Name")).toBe("Note Name");
    // Just-opened link: an empty (but non-null) query.
    expect(wikiLinkQuery("[[")).toBe("");
    // The most recent open link wins.
    expect(wikiLinkQuery("[[Done]] then [[Nex")).toBe("Nex");
  });

  it("returns null when the caret is not inside an open wikilink", () => {
    expect(wikiLinkQuery("no brackets here")).toBeNull();
    // A closed link is not in-progress.
    expect(wikiLinkQuery("[[Home]]")).toBeNull();
    // A pipe starts an alias, ending the title query.
    expect(wikiLinkQuery("[[Target|al")).toBeNull();
    // A newline breaks out of the link.
    expect(wikiLinkQuery("[[Multi\nline")).toBeNull();
    expect(wikiLinkQuery("")).toBeNull();
  });
});

describe("filterTitles", () => {
  it("ranks case-insensitive substring matches by earliest match, then alphabetically", () => {
    // 'a' appears at offset 0 in Apple, 1 in Banana, 2 in Grape; Cherry has none.
    expect(filterTitles(["Banana", "Grape", "Apple", "Cherry"], "a")).toEqual([
      "Apple",
      "Banana",
      "Grape",
    ]);
    // Equal offsets fall back to alphabetical order.
    expect(filterTitles(["Prologue", "Project"], "pro")).toEqual([
      "Project",
      "Prologue",
    ]);
  });

  it("dedupes titles that normalize alike and caps the result at the limit", () => {
    expect(filterTitles(["Note", "note", "NOTE"], "note")).toEqual(["Note"]);
    // An empty query returns the first `limit` titles in order.
    expect(filterTitles(["a", "b", "c", "d"], "", 2)).toEqual(["a", "b"]);
  });
});

describe("scanWikiLinks", () => {
  it("finds each [[link]] with its character offsets and parsed target", () => {
    const [match] = scanWikiLinks("Link to [[Home]] here");
    expect(match.start).toBe(8);
    expect(match.end).toBe(16);
    expect(match.link).toEqual({ target: "Home" });
  });

  it("parses an alias and scans multiple links in order", () => {
    const matches = scanWikiLinks("[[Target|Alias]] and [[Other]]");
    expect(matches.map((m) => m.link)).toEqual([
      { target: "Target", alias: "Alias" },
      { target: "Other" },
    ]);
  });

  it("skips an empty-target [[ ]] (not a link)", () => {
    expect(scanWikiLinks("before [[ ]] after")).toEqual([]);
  });
});

describe("table bridge", () => {
  const markdown = "Before\n\n| Name | Count | State | Other |\n| :--- | ---: | :---: | --- |\n| **bold** *italic* `code` | a\\|b |  | [[Home\\|Start]] |\n\n# After\n";

  it("maps header and body cells to paragraphs with inline marks and alignment", () => {
    const table = markdownToTipTapDoc(markdown).content![1];
    expect(table.type).toBe("table");
    expect(table.content![0].type).toBe("tableRow");
    expect(table.content![0].content!.map((cell) => cell.type)).toEqual(Array(4).fill("tableHeader"));
    const body = table.content![1].content!;
    expect(body.map((cell) => cell.attrs?.align)).toEqual(["left", "right", "center", null]);
    expect(body[0]).toEqual({ type: "tableCell", attrs: { align: "left" }, content: [{
      type: "paragraph", content: [
        { type: "text", text: "bold", marks: [{ type: "bold" }] },
        { type: "text", text: " " },
        { type: "text", text: "italic", marks: [{ type: "italic" }] },
        { type: "text", text: " " },
        { type: "text", text: "code", marks: [{ type: "code" }] },
      ],
    }] });
    expect(body[1].content![0].content![0].text).toBe("a|b");
    expect(body[2].content).toEqual([{ type: "paragraph" }]);
  });

  it("preserves Markdown bytes through save/reload, including surrounding blocks", () => {
    const saved = tipTapDocToMarkdown(markdownToTipTapDoc(markdown));
    expect(saved).toBe(markdown);
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(saved))).toBe(saved);
  });

  it("stores a headerless table with an empty GFM header without promoting data", () => {
    const table = markdownToTipTapDoc("| H |\n| :---: |\n| Data |\n").content![0];
    table.content![0].content![0].type = "tableCell";
    const doc = { type: "doc", content: [table] };
    const saved = tipTapDocToMarkdown(doc);
    expect(saved).toBe("|  |\n| :---: |\n| H |\n| Data |\n");
    expect(markdownToTipTapDoc(saved)).toEqual(doc);
    expect(tipTapDocToMarkdown(markdownToTipTapDoc(saved))).toBe(saved);
  });
});
