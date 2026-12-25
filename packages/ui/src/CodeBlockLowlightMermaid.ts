import { CodeBlockLowlight } from "@tiptap/extension-code-block-lowlight";
import type { NodeViewProps } from "@tiptap/core";
import { isMermaidLanguage, renderMermaidPreviewForBlock } from "./mermaid-preview.js";

export const MermaidCodeBlock = CodeBlockLowlight.extend({
  addAttributes() {
    return {
      ...(this.parent?.() ?? {}),
      id: {
        default: () => randomId(),
        parseHTML: (element: HTMLElement) => element.getAttribute("data-id") || randomId(),
        renderHTML: (attributes: { id?: string }) =>
          attributes.id ? { "data-id": attributes.id } : {},
      },
    };
  },

  addNodeView() {
    return (props) => createCodeBlockView(props as NodeViewProps);
  },
});

function createCodeBlockView({ node, updateAttributes, editor, getPos }: NodeViewProps) {
  const dom = document.createElement("figure");
  dom.className = "code-block";

  const header = document.createElement("figcaption");
  header.className = "code-block__header";

  const controls = document.createElement("div");
  controls.className = "code-block__controls";

  const languageBadge = document.createElement("span");
  languageBadge.className = "code-block__language";

  const languageInput = document.createElement("input");
  languageInput.className = "code-block__language-input";
  languageInput.type = "text";
  languageInput.placeholder = "plain text";
  languageInput.spellcheck = false;

  const collapseButton = document.createElement("button");
  collapseButton.className = "code-block__toggle";
  collapseButton.type = "button";

  header.append(languageBadge, controls);
  controls.append(languageInput, collapseButton);

  const body = document.createElement("div");
  body.className = "code-block__body";

  const lineNumbers = document.createElement("div");
  lineNumbers.className = "code-block__line-numbers";
  lineNumbers.setAttribute("aria-hidden", "true");

  const pre = document.createElement("pre");
  const code = document.createElement("code");
  code.spellcheck = false;
  pre.appendChild(code);

  body.append(lineNumbers, pre);

  const preview = document.createElement("div");
  preview.className = "code-block__preview";
  preview.hidden = true;

  dom.append(header, body, preview);

  let currentNode = node;
  // `undefined` means "follow the caret": a Mermaid block shows its diagram
  // until the caret is inside it (issue #17), a plain code block shows its
  // source. `true`/`false` pin the source open/closed for that block.
  let pinned: boolean | undefined;
  // The editor has no focus before the reader clicks into it, so a Mermaid
  // block starts as a diagram even when the caret happens to sit inside it.
  let editorBlurred = true;
  let previewFrame: number | null = null;

  const schedulePreview = (): void => {
    if (previewFrame !== null) cancelAnimationFrame(previewFrame);
    previewFrame = requestAnimationFrame(() => {
      previewFrame = null;
      void renderMermaidPreviewForBlock(dom);
    });
  };

  const isMermaid = (): boolean =>
    isMermaidLanguage(normalizeLanguage(currentNode.attrs.language));

  /** Whether the caret currently sits inside this block. */
  const caretInside = (): boolean => {
    if (editorBlurred) return false;
    let pos: number | undefined;
    try {
      pos = getPos();
    } catch {
      return false;
    }
    if (typeof pos !== "number") return false;
    const { from, to } = editor.state.selection;
    return from >= pos && to <= pos + currentNode.nodeSize;
  };

  /** Whether the block's source is shown next to the diagram. */
  const sourceVisible = (): boolean => {
    if (pinned === true) return true;
    if (isMermaid()) return caretInside();
    return pinned !== false;
  };

  const syncSource = (): void => {
    const visible = sourceVisible();
    body.hidden = !visible;
    collapseButton.textContent = visible ? "Hide code" : "Show code";
    collapseButton.setAttribute("aria-expanded", String(visible));
    collapseButton.setAttribute(
      "aria-label",
      visible ? "Hide the source code" : "Show the source code",
    );
    dom.dataset.sourceVisible = String(visible);
  };

  const commitLanguage = (): void => {
    const next = normalizeLanguage(languageInput.value);
    const current = normalizeLanguage(currentNode.attrs.language);
    if (next === current) return;
    updateAttributes({ language: next === "" ? null : next });
  };

  languageInput.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      commitLanguage();
      languageInput.blur();
    }
  });
  languageInput.addEventListener("blur", commitLanguage);

  collapseButton.addEventListener("mousedown", (event) => event.preventDefault());
  collapseButton.addEventListener("click", () => {
    if (sourceVisible()) {
      pinned = false;
      // Hiding the source of the block the caret is in would edit invisible
      // text, so the editor lets go of the focus first.
      if (caretInside()) editor.commands.blur();
    } else {
      pinned = true;
    }
    syncSource();
  });

  const sync = (): void => {
    const language = normalizeLanguage(currentNode.attrs.language);
    const id = typeof currentNode.attrs.id === "string" ? currentNode.attrs.id : randomId();

    dom.dataset.language = language;
    pre.dataset.id = id;
    languageBadge.textContent = language === "" ? "plain text" : language;
    if (document.activeElement !== languageInput) languageInput.value = language;
    code.className = language === "" ? "" : `language-${language}`;
    lineNumbers.textContent = lineNumberText(currentNode.textContent);
    syncSource();
    schedulePreview();
  };

  // The source follows the caret, so the block re-reads the selection whenever
  // it moves and whenever the editor gains or loses the focus.
  const onEditorFocus = (): void => {
    editorBlurred = false;
    syncSource();
  };
  const onEditorBlur = (): void => {
    editorBlurred = true;
    syncSource();
  };
  const onSelectionUpdate = (): void => {
    syncSource();
  };

  editor.on("focus", onEditorFocus);
  editor.on("blur", onEditorBlur);
  editor.on("selectionUpdate", onSelectionUpdate);

  sync();

  return {
    dom,
    contentDOM: code,
    // The node view renders its own chrome (mermaid preview, header controls,
    // line numbers) around the editable `code`. Writing the rendered SVG into
    // `preview` mutates the node view's DOM, which ProseMirror's MutationObserver
    // would otherwise treat as an edit — recreating the node view, which
    // schedules another render, which mutates the DOM again: an infinite loop.
    // Tell ProseMirror to ignore every mutation that isn't inside the editable
    // `code` element so only real content edits redraw the node.
    ignoreMutation(mutation: MutationRecord | { type: "selection"; target: Node }) {
      if (mutation.type === "selection") return false;
      return !code.contains(mutation.target);
    },
    update(updatedNode: typeof node) {
      if (updatedNode.type !== currentNode.type) return false;
      currentNode = updatedNode;
      sync();
      return true;
    },
    destroy() {
      if (previewFrame !== null) cancelAnimationFrame(previewFrame);
      editor.off("focus", onEditorFocus);
      editor.off("blur", onEditorBlur);
      editor.off("selectionUpdate", onSelectionUpdate);
    },
  };
}

function normalizeLanguage(language: unknown): string {
  return typeof language === "string" ? language.trim().toLowerCase() : "";
}

function lineNumberText(text: string): string {
  const lineCount = Math.max(1, text.split("\n").length);
  return Array.from({ length: lineCount }, (_, index) => `${index + 1}`).join("\n");
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `m${crypto.randomUUID().slice(0, 8)}`;
  }
  return `m${Math.random().toString(36).slice(2, 10)}`;
}
