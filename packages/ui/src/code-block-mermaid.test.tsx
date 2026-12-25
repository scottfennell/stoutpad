import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, waitFor } from "@testing-library/react";

const { mermaidRenderMock } = vi.hoisted(() => ({
  mermaidRenderMock: vi.fn(async (_id: string, source: string) => ({
    svg: `<svg data-source="${source.replace(/"/gu, "&quot;")}"></svg>`,
  })),
}));

vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: mermaidRenderMock,
  },
}));

import { TipTapEditor } from "./TipTapEditor.js";
import type { Editor } from "@tiptap/core";

afterEach(() => {
  mermaidRenderMock.mockReset();
  mermaidRenderMock.mockImplementation(async (_id: string, source: string) => ({
    svg: `<svg data-source="${source.replace(/"/gu, "&quot;")}"></svg>`,
  }));
  cleanup();
});

const MERMAID_NOTE = "Intro text\n\n```mermaid\ngraph TD\n  A --> B\n```\n";

function codeBlockBody(): HTMLElement {
  const body = document.querySelector<HTMLElement>(".code-block__body");
  if (!body) throw new Error("no code block body");
  return body;
}

function codeBlockToggle(): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>(".code-block__toggle");
  if (!button) throw new Error("no code block toggle");
  return button;
}

/** The position of the first code block in the document. */
function codeBlockPosition(editor: Editor): number {
  let found = -1;
  editor.state.doc.descendants((node, at) => {
    if (found !== -1) return false;
    if (node.type.name === "codeBlock") {
      found = at;
      return false;
    }
    return true;
  });
  if (found === -1) throw new Error("no code block in the document");
  return found;
}

function renderNote(markdown: string, holder: { editor: Editor | null }): void {
  render(
    <TipTapEditor
      markdown={markdown}
      onEditorReady={(editor) => {
        holder.editor = editor;
      }}
    />,
  );
}

describe("Mermaid code blocks", () => {
  it("shows the diagram instead of the source by default", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote(MERMAID_NOTE, holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block__preview svg")).toBeTruthy();
    });

    expect(codeBlockBody().hidden).toBe(true);
    expect(codeBlockToggle().textContent).toBe("Show code");
  });

  it("reveals the source while the caret is inside the block", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote(MERMAID_NOTE, holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block__preview svg")).toBeTruthy();
    });
    expect(codeBlockBody().hidden).toBe(true);

    await act(async () => {
      const editor = holder.editor!;
      editor.view.dom.dispatchEvent(new FocusEvent("focus"));
      editor.commands.setTextSelection(codeBlockPosition(editor) + 1);
    });

    await waitFor(() => {
      expect(codeBlockBody().hidden).toBe(false);
    });
    expect(codeBlockToggle().textContent).toBe("Hide code");
  });

  it("collapses the source again when the caret leaves the block", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote(MERMAID_NOTE, holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block__preview svg")).toBeTruthy();
    });

    await act(async () => {
      const editor = holder.editor!;
      editor.view.dom.dispatchEvent(new FocusEvent("focus"));
      editor.commands.setTextSelection(codeBlockPosition(editor) + 1);
    });
    await waitFor(() => {
      expect(codeBlockBody().hidden).toBe(false);
    });

    // Move the caret back into the paragraph above the block.
    await act(async () => {
      holder.editor!.commands.setTextSelection(1);
    });

    await waitFor(() => {
      expect(codeBlockBody().hidden).toBe(true);
    });
    expect(codeBlockToggle().textContent).toBe("Show code");
  });

  it("keeps a plain code block's source visible", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote("```js\nconst a = 1;\n```\n", holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block pre code")?.textContent).toContain("const a");
    });

    expect(codeBlockBody().hidden).toBe(false);
    expect(codeBlockToggle().textContent).toBe("Hide code");
  });

  it("collapses a plain code block with the Hide code button", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote("```js\nconst a = 1;\n```\n", holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block pre code")).toBeTruthy();
    });

    fireEvent.click(codeBlockToggle());

    expect(codeBlockBody().hidden).toBe(true);
    expect(codeBlockToggle().textContent).toBe("Show code");
  });

  it("pins the source of a Mermaid block open with the Show code button", async () => {
    const holder: { editor: Editor | null } = { editor: null };
    renderNote(MERMAID_NOTE, holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block__preview svg")).toBeTruthy();
    });

    fireEvent.click(codeBlockToggle());

    expect(codeBlockBody().hidden).toBe(false);
    expect(codeBlockToggle().textContent).toBe("Hide code");
  });

  it("drops scripting from the rendered diagram", async () => {
    mermaidRenderMock.mockResolvedValueOnce({
      svg: '<svg onload="window.__pwned = 1"><script>window.__pwned = 1</script><text>ok</text></svg>',
    });

    const holder: { editor: Editor | null } = { editor: null };
    renderNote(MERMAID_NOTE, holder);

    await waitFor(() => {
      expect(document.querySelector(".code-block__preview svg")).toBeTruthy();
    });

    expect(document.querySelector(".code-block__preview script")).toBeNull();
    expect(document.querySelector(".code-block__preview svg")?.getAttribute("onload")).toBeNull();
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });
});
