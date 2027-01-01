import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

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

import { TipTapEditor, WikiLinkSuggestions } from "./TipTapEditor.js";
import type { Editor } from "@tiptap/core";
import { parseMarkdown } from "@stout/core";
import type { WikiLinkContext } from "./editor.js";

afterEach(() => {
  mermaidRenderMock.mockReset();
  mermaidRenderMock.mockImplementation(async (_id: string, source: string) => ({
    svg: `<svg data-source="${source.replace(/"/gu, "&quot;")}"></svg>`,
  }));
  cleanup();
});

const NOTE = `# Project Plan

Ship the **walking** skeleton.

- [x] Init repo
- [ ] Write docs
`;

describe("TipTapEditor", () => {
  it("renders a representative note with formatting and checkboxes live", async () => {
    render(<TipTapEditor markdown={NOTE} />);

    // Heading and prose render as rich text.
    await waitFor(() => expect(screen.getByText("Project Plan")).toBeTruthy());
    expect(screen.getByText("walking").tagName.toLowerCase()).toBe("strong");

    // The task list renders one checkbox per item, reflecting checked state.
    const checkboxes = await waitFor(() => {
      const found = document.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]',
      );
      expect(found.length).toBe(2);
      return found;
    });
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);
  });

  it("renders an embedded attachment as a live <img> at its hosted URL", async () => {
    render(<TipTapEditor markdown={"![Diagram](assets/diagram.png)\n"} />);

    const img = await waitFor(() => {
      const found = document.querySelector("img");
      expect(found).toBeTruthy();
      return found!;
    });
    // The stored repo-relative path is served from the hosted `/assets` mount.
    expect(img.getAttribute("src")).toBe("/assets/diagram.png");
    expect(img.getAttribute("alt")).toBe("Diagram");
  });

  it("renders fenced code blocks through the codeBlock extension", async () => {
    render(<TipTapEditor markdown={"```mermaid\ngraph TD\n  A --> B\n```\n"} />);

    await waitFor(() => {
      const code = document.querySelector(".code-block pre code");
      expect(code).toBeTruthy();
      expect(code?.textContent).toContain("graph TD");
    });

    expect(document.querySelector(".code-block__language")?.textContent).toBe("mermaid");
    expect(document.querySelector(".code-block__line-numbers")?.textContent).toBe("1\n2");

    await waitFor(() => {
      const preview = document.querySelector(".code-block__preview svg");
      expect(preview).toBeTruthy();
      expect(preview?.getAttribute("data-source")).toContain("graph TD");
    });
  });

  it("replaces an old Mermaid error instead of stacking messages", async () => {
    mermaidRenderMock
      .mockRejectedValueOnce(new Error("bad diagram"))
      .mockResolvedValueOnce({ svg: '<svg data-source="good"></svg>' });

    const view = render(<TipTapEditor markdown={"```mermaid\ngraph TD\n  broken\n```\n"} />);

    await waitFor(() => {
      expect(document.querySelectorAll(".code-block__preview-error")).toHaveLength(1);
    });

    view.rerender(<TipTapEditor markdown={"```mermaid\ngraph TD\n  good\n```\n"} />);

    await waitFor(() => {
      expect(document.querySelectorAll(".code-block__preview-error")).toHaveLength(0);
      const preview = document.querySelector(".code-block__preview svg");
      expect(preview).toBeTruthy();
      expect(preview?.getAttribute("data-source")).toBe("good");
    });
  });
});

/** A wikilink context where only "Home" resolves; everything else is broken. */
function homeOnlyContext(overrides: Partial<WikiLinkContext> = {}): WikiLinkContext {
  return {
    titles: ["Home", "Notes"],
    resolve: (target) => (target === "Home" ? "home" : null),
    ...overrides,
  };
}

describe("TipTapEditor wikilinks", () => {
  it("styles resolved and broken [[links]] distinctly", async () => {
    render(
      <TipTapEditor
        markdown="See [[Home]] and [[Ghost]] today"
        wikiLinks={homeOnlyContext()}
      />,
    );

    const links = await waitFor(() => {
      const found = document.querySelectorAll<HTMLElement>(".wikilink");
      expect(found.length).toBe(2);
      return found;
    });

    // The resolved link carries the target's note path; the broken one does not
    // and is additionally flagged with the `wikilink-broken` class.
    const resolved = [...links].find(
      (el) => el.getAttribute("data-wikilink-target") === "Home",
    );
    const broken = [...links].find(
      (el) => el.getAttribute("data-wikilink-target") === "Ghost",
    );
    expect(resolved?.getAttribute("data-wikilink-path")).toBe("home");
    expect(resolved?.classList.contains("wikilink-broken")).toBe(false);
    expect(broken?.getAttribute("data-wikilink-path")).toBeNull();
    expect(broken?.classList.contains("wikilink-broken")).toBe(true);
  });

  it("navigates when a resolved link is clicked, but not a broken one", async () => {
    const onNavigate = vi.fn();
    render(
      <TipTapEditor
        markdown="See [[Home]] and [[Ghost]]"
        wikiLinks={homeOnlyContext({ onNavigate })}
      />,
    );

    const links = await waitFor(() => {
      const found = document.querySelectorAll<HTMLElement>(".wikilink");
      expect(found.length).toBe(2);
      return found;
    });
    const resolved = [...links].find(
      (el) => el.getAttribute("data-wikilink-target") === "Home",
    )!;
    const broken = [...links].find(
      (el) => el.getAttribute("data-wikilink-target") === "Ghost",
    )!;

    fireEvent.click(broken);
    expect(onNavigate).not.toHaveBeenCalled();

    fireEvent.click(resolved);
    expect(onNavigate).toHaveBeenCalledWith("home", "Home");
  });
});

describe("WikiLinkSuggestions", () => {
  it("renders the ranked titles as a listbox marking the active option", () => {
    render(
      <WikiLinkSuggestions
        items={["Home", "Notes"]}
        activeIndex={1}
        onPick={() => undefined}
      />,
    );

    const options = screen.getAllByRole("option");
    expect(options.map((el) => el.textContent)).toEqual(["Home", "Notes"]);
    expect(options[1].getAttribute("aria-selected")).toBe("true");
    expect(options[0].getAttribute("aria-selected")).toBe("false");
  });

  it("picks the title under the pointer (on mousedown, before blur)", () => {
    const onPick = vi.fn();
    render(
      <WikiLinkSuggestions items={["Home", "Notes"]} activeIndex={0} onPick={onPick} />,
    );

    fireEvent.mouseDown(screen.getByRole("button", { name: "Notes" }));
    expect(onPick).toHaveBeenCalledWith("Notes");
  });
});


describe("TipTapEditor tables", () => {
  const markdown = "Before\n\n| Name | Count |\n| :--- | ---: |\n| **bold** | a\\|b |\n\nAfter\n";

  async function mountTable() {
    const onChange = vi.fn();
    const view = render(<TipTapEditor markdown={markdown} onChange={onChange} />);
    const dom = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".tiptap");
      expect(found?.querySelector("table")).toBeTruthy();
      return found!;
    });
    const editor = (dom as HTMLElement & { editor: Editor }).editor;
    const select = (element: Element) => act(() => {
      editor.commands.setTextSelection(editor.view.posAtDOM(element, 0));
    });
    const savedTable = () => {
      const saved = onChange.mock.calls.at(-1)![0] as string;
      const table = parseMarkdown(saved).blocks.find((block) => block.type === "table");
      if (!table || table.type !== "table") throw new Error("Expected saved table");
      return { saved, table };
    };
    return { onChange, view, dom, editor, select, savedTable };
  }

  it("adds and removes rows/columns through accessible buttons and reloads the result", async () => {
    const { onChange, view, dom, select, savedTable } = await mountTable();
    expect(screen.queryByRole("group", { name: "Table controls" })).toBeNull();
    select(dom.querySelector("td p")!);
    await screen.findByRole("group", { name: "Table controls" });
    expect(dom.querySelector(".tableWrapper table")).toBeTruthy();
    expect(dom.querySelector("th")?.style.textAlign).toBe("left");
    expect(dom.querySelectorAll("th")[1].style.textAlign).toBe("right");

    fireEvent.click(screen.getByRole("button", { name: "Add row" }));
    expect(dom.querySelectorAll("tr")).toHaveLength(3);
    expect(savedTable().table.rows).toEqual([["**bold**", "a|b"], ["", ""]]);
    fireEvent.click(screen.getByRole("button", { name: "Add column" }));
    expect(dom.querySelectorAll("tr")[0].children).toHaveLength(3);
    expect(savedTable().table.header).toEqual(["Name", "", "Count"]);
    expect(savedTable().table.align).toEqual(["left", "none", "right"]);

    select(dom.querySelectorAll("tr")[2].querySelector("p")!);
    fireEvent.click(screen.getByRole("button", { name: "Delete row" }));
    expect(dom.querySelectorAll("tr")).toHaveLength(2);
    select(dom.querySelectorAll("tr")[1].children[1].querySelector("p")!);
    fireEvent.click(screen.getByRole("button", { name: "Delete column" }));
    expect(dom.querySelectorAll("tr")[0].children).toHaveLength(2);
    expect(savedTable().saved).toBe(markdown);

    // A real cell edit reaches Markdown, then survives a fresh editor mount.
    select(dom.querySelectorAll("td p")[1]);
    act(() => { (dom as HTMLElement & { editor: Editor }).editor.commands.insertContent("Edited "); });
    const saved = savedTable().saved;
    expect(saved).toContain("Edited a\\|b");
    expect(saved).toContain("**bold**");
    view.unmount();
    render(<TipTapEditor markdown={saved} onChange={onChange} />);
    await waitFor(() => expect(screen.getByText("Edited a|b")).toBeTruthy());
    expect(screen.getByText("Before")).toBeTruthy();
    expect(screen.getByText("After")).toBeTruthy();
  });

  it("toggles the header without dropping its text, and preserves headerless reloads", async () => {
    const { view, dom, select, savedTable } = await mountTable();
    select(dom.querySelector("td p")!);
    fireEvent.click(await screen.findByRole("button", { name: "Toggle header row" }));
    expect(dom.querySelectorAll("th")).toHaveLength(0);
    expect(savedTable().table.header).toEqual(["", ""]);
    expect(savedTable().table.rows[0]).toEqual(["Name", "Count"]);
    const saved = savedTable().saved;
    view.unmount();
    const changes = vi.fn();
    render(<TipTapEditor markdown={saved} onChange={changes} />);
    await waitFor(() => expect(document.querySelectorAll("tr")).toHaveLength(2));
    expect(document.querySelectorAll("th")).toHaveLength(0);
    const nextDom = document.querySelector<HTMLElement>(".tiptap")!;
    const nextEditor = (nextDom as HTMLElement & { editor: Editor }).editor;
    act(() => { nextEditor.commands.setTextSelection(nextEditor.view.posAtDOM(nextDom.querySelector("td p")!, 0)); });
    fireEvent.click(await screen.findByRole("button", { name: "Toggle header row" }));
    expect(document.querySelectorAll("th")).toHaveLength(2);
    expect(changes.mock.calls.at(-1)![0]).toBe(markdown);
  });

  it("keeps Tab/Shift+Tab navigation and offers Alt+F10 access to the controls", async () => {
    const { dom, editor, select } = await mountTable();
    select(dom.querySelector("td p")!);
    fireEvent.keyDown(dom, { key: "Tab" });
    expect(editor.state.selection.$from.parent.textContent).toBe("a|b");
    fireEvent.keyDown(dom, { key: "Tab", shiftKey: true });
    expect(editor.state.selection.$from.parent.textContent).toBe("bold");
    fireEvent.keyDown(dom, { key: "F10", altKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add row" }));
    select(dom.querySelectorAll(":scope > p")[1]);
    expect(screen.queryByRole("group", { name: "Table controls" })).toBeNull();
  });

  it("rejects unsupported cell formatting visibly instead of silently discarding it", async () => {
    const { dom, editor, select, onChange } = await mountTable();
    select(dom.querySelectorAll("td p")[1]);
    onChange.mockClear();
    act(() => {
      editor.commands.insertContent({ type: "text", text: "unsupported", marks: [{ type: "strike" }] });
    });
    expect(await screen.findByRole("status")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain("This edit was not applied");
    expect(dom.textContent).not.toContain("unsupported");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("inserts a new editable table and omits editing controls in read-only mode", async () => {
    const onChange = vi.fn();
    const view = render(<TipTapEditor markdown="Hello" onChange={onChange} />);
    fireEvent.click(await screen.findByRole("button", { name: "Insert table" }));
    expect(document.querySelectorAll("tr")).toHaveLength(3);
    expect(onChange.mock.calls.at(-1)![0]).toContain("| --- | --- |");
    view.rerender(<TipTapEditor markdown={markdown} editable={false} />);
    expect(screen.queryByRole("button", { name: "Insert table" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Table controls" })).toBeNull();
  });
});

it("retains alignment when new rows outlive the original table rows", async () => {
  const onChange = vi.fn();
  render(<TipTapEditor markdown={"| H | I |\n| :---: | ---: |\n| a | b |\n"} onChange={onChange} />);
  const dom = await waitFor(() => {
    const found = document.querySelector<HTMLElement>(".tiptap");
    expect(found?.querySelector("td")).toBeTruthy();
    return found!;
  });
  const editor = (dom as HTMLElement & { editor: Editor }).editor;
  const selectRow = (row: number) => act(() => {
    editor.commands.setTextSelection(editor.view.posAtDOM(dom.querySelectorAll("tr")[row].querySelector("p")!, 0));
  });
  selectRow(1);
  fireEvent.click(await screen.findByRole("button", { name: "Add row" }));
  selectRow(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete row" }));
  selectRow(0);
  fireEvent.click(screen.getByRole("button", { name: "Delete row" }));
  expect(dom.querySelectorAll("tr")).toHaveLength(1);
  expect(onChange.mock.calls.at(-1)![0]).toContain("| :---: | ---: |");
});

describe("TipTapEditor formatting toolbar", () => {
  it("formats a selected block while preserving the surrounding canonical bytes and selection", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    const ready = (value: Editor | null) => { editor = value; };
    const view = render(<TipTapEditor markdown={"# Title\n\nShip the **walking** skeleton.\n"} onChange={onChange} onEditorReady={ready} />);
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const text = screen.getByText("walking").firstChild!;
    const from = instance.view.posAtDOM(text, 0);
    act(() => { instance.commands.setTextSelection({ from, to: from + 7 }); });
    expect(screen.getByTestId("format-toolbar")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Bold" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.keyDown(instance.view.dom, { key: "F10", altKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Bold" }));
    fireEvent.click(screen.getByRole("button", { name: "Heading 2" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("# Title\n\n## Ship the **walking** skeleton.\n");
    expect(instance.state.selection.from).toBe(from);
    expect(instance.state.selection.to).toBe(from + 7);
    view.unmount();
    expect(editor).toBeNull();
  });
  it("applies strikethrough and highlight as canonical Markdown", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    render(
      <TipTapEditor
        markdown={"Ship the walking skeleton.\n"}
        onChange={onChange}
        onEditorReady={(value) => { editor = value; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const text = screen.getByText("Ship the walking skeleton.").firstChild!;
    const from = instance.view.posAtDOM(text, 0);
    const length = text.textContent!.length;
    act(() => { instance.commands.setTextSelection({ from, to: from + length }); });
    fireEvent.click(screen.getByRole("button", { name: "Strikethrough" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("~~Ship the walking skeleton.~~\n");
    // The mark can be taken back off again, which keeps the note canonical.
    act(() => { instance.commands.setTextSelection({ from, to: from + length }); });
    fireEvent.click(screen.getByRole("button", { name: "Strikethrough" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("Ship the walking skeleton.\n");
    act(() => { instance.commands.setTextSelection({ from, to: from + length }); });
    fireEvent.click(screen.getByRole("button", { name: "Highlight" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("==Ship the walking skeleton.==\n");
  });
  it("applies underline to a selection and reloads the canonical Markdown", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    const ready = (value: Editor | null) => { editor = value; };
    const { unmount } = render(<TipTapEditor markdown={"Before text after.\n"} onChange={onChange} onEditorReady={ready} />);
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const text = screen.getByText("Before text after.").firstChild!;
    const from = instance.view.posAtDOM(text, 7);
    act(() => { instance.commands.setTextSelection({ from, to: from + 4 }); });
    expect(screen.getByRole("button", { name: "Underline" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(screen.getByRole("button", { name: "Underline" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("Before ++text++ after.\n");
    expect(screen.getByRole("button", { name: "Underline" }).getAttribute("aria-pressed")).toBe("true");
    expect(instance.state.selection.from).toBe(from);
    expect(instance.state.selection.to).toBe(from + 4);
    unmount();
    render(<TipTapEditor markdown={"Before ++text++ after.\n"} onChange={vi.fn()} onEditorReady={ready} />);
    await waitFor(() => expect(editor).not.toBeNull());
    expect(screen.getByText("text").closest("u")).toBeTruthy();
  });

  it("combines the emphasis marks so no format is silently dropped", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    render(
      <TipTapEditor
        markdown={"Ship the **walking** skeleton.\n"}
        onChange={onChange}
        onEditorReady={(value) => { editor = value; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const text = screen.getByText("walking").firstChild!;
    const from = instance.view.posAtDOM(text, 0);
    act(() => { instance.commands.setTextSelection({ from, to: from + 7 }); });
    // Strikethrough joins the bold instead of replacing it (ADR 0020).
    fireEvent.click(screen.getByRole("button", { name: "Strikethrough" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("Ship the **~~walking~~** skeleton.\n");
  });
  it("keeps both marks when bold is applied on top of italic, through a reload", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    const { unmount } = render(
      <TipTapEditor
        markdown={"Ship the walking skeleton.\n"}
        onChange={onChange}
        onEditorReady={(value) => { editor = value; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const text = screen.getByText("Ship the walking skeleton.").firstChild!;
    const from = instance.view.posAtDOM(text, 0);
    act(() => { instance.commands.setTextSelection({ from, to: from + 4 }); });
    fireEvent.click(screen.getByRole("button", { name: "Bold" }));
    fireEvent.click(screen.getByRole("button", { name: "Italic" }));
    const saved = onChange.mock.calls.at(-1)?.[0];
    // Both marks survive the save: the canonical Markdown carries them.
    expect(saved).toBe("***Ship*** the walking skeleton.\n");
    unmount();

    // Reloading the saved note keeps both marks on the run.
    const reloaded = vi.fn();
    render(
      <TipTapEditor
        markdown={saved}
        onChange={reloaded}
        onEditorReady={(value) => { editor = value; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const reloadedRun = screen.getByText("Ship");
    expect(reloadedRun.closest("strong")).toBeTruthy();
    expect(reloadedRun.closest("em")).toBeTruthy();
  });
  it("hides the toolbar in read-only mode even with a selection", async () => {
    let editor: Editor | null = null;
    render(<TipTapEditor markdown="Some text\n" editable={false} onEditorReady={(value) => { editor = value; }} />);
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { (editor as unknown as Editor).commands.setTextSelection({ from: 1, to: 5 }); });
    expect(screen.queryByTestId("format-toolbar")).toBeNull();
  });
  it("hides the toolbar inside a table, where the table controls apply", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    render(
      <TipTapEditor
        markdown={"| Name | Count |\n| :--- | ---: |\n| a | b |\n"}
        onChange={onChange}
        onEditorReady={(value) => { editor = value; }}
      />,
    );
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    const dom = await waitFor(() => {
      const found = document.querySelector<HTMLElement>(".tiptap");
      expect(found?.querySelector("td")).toBeTruthy();
      return found!;
    });
    const cell = dom.querySelector("td p")!;
    const from = instance.view.posAtDOM(cell, 0);
    act(() => { instance.commands.setTextSelection({ from, to: from + 1 }); });
    expect(screen.queryByTestId("format-toolbar")).toBeNull();
    // Alt+F10 still reaches the table controls.
    fireEvent.keyDown(instance.view.dom, { key: "F10", altKey: true });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Add row" }));
  });
  it("hides the toolbar for a collapsed caret", async () => {
    let editor: Editor | null = null;
    render(<TipTapEditor markdown="Some text\n" onEditorReady={(value) => { editor = value; }} />);
    await waitFor(() => expect(editor).not.toBeNull());
    act(() => { (editor as unknown as Editor).commands.setTextSelection(3); });
    expect(screen.queryByTestId("format-toolbar")).toBeNull();
  });
});

describe("image controls", () => {
  it("edits alt text, preserves surrounding bytes, and survives reload", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    const markdown = "# Title\n\n![old](assets/x.png)\n\nAfter **text**.\n";
    const view = render(<TipTapEditor markdown={markdown} onChange={onChange} onEditorReady={(value) => { editor = value; }} />);
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    expect(screen.queryByRole("group", { name: "Image controls" })).toBeNull();
    act(() => { instance.commands.setNodeSelection(7); });
    const input = screen.getByRole("textbox", { name: "Alt text" });
    fireEvent.keyDown(instance.view.dom, { key: "F10", altKey: true });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: "new alt" } });
    const saved = "# Title\n\n![new alt](assets/x.png)\n\nAfter **text**.\n";
    expect(onChange.mock.calls.at(-1)?.[0]).toBe(saved);
    fireEvent.change(input, { target: { value: "new] alt" } });
    expect(screen.getByRole("status").textContent).toContain("cannot contain ]");
    expect(onChange.mock.calls.at(-1)?.[0]).toBe(saved);
    view.unmount();
    render(<TipTapEditor markdown={saved} />);
    expect((await screen.findByRole("img")).getAttribute("alt")).toBe("new alt");
  });

  it("deletes the sole image and leaves a valid editable document", async () => {
    let editor: Editor | null = null;
    const onChange = vi.fn();
    render(<TipTapEditor markdown={"![old](assets/x.png)\n"} onChange={onChange} onEditorReady={(value) => { editor = value; }} />);
    await waitFor(() => expect(editor).not.toBeNull());
    const instance = editor as unknown as Editor;
    act(() => { instance.commands.setNodeSelection(0); });
    fireEvent.click(screen.getByRole("button", { name: "Delete image" }));
    expect(onChange.mock.calls.at(-1)?.[0]).toBe("\n");
    expect(instance.state.doc.check()).toBeUndefined();
    expect(instance.getJSON().content?.[0]?.type).toBe("paragraph");
    expect(screen.queryByRole("group", { name: "Image controls" })).toBeNull();
  });
});
