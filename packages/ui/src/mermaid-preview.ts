import mermaid from "mermaid";
import { sanitizeMermaidSvg } from "./mermaid-svg.js";

const MERMAID_LANGUAGES = new Set(["mermaid", "mmd", "mindmap"]);

/** Whether a fenced block's language is rendered as a Mermaid diagram. */
export function isMermaidLanguage(language: string): boolean {
  return MERMAID_LANGUAGES.has(language.trim().toLowerCase());
}

// `securityLevel` is pinned explicitly rather than left to Mermaid's default:
// "strict" escapes diagram text and refuses script and HTML in labels. The
// rendered SVG is sanitized again in `mermaid-svg.ts` before it is inserted.
mermaid.initialize({
  startOnLoad: false,
  suppressErrorRendering: true,
  securityLevel: "strict",
});

export async function renderMermaidPreviews(root: ParentNode): Promise<void> {
  const blocks = root.querySelectorAll<HTMLElement>(".code-block[data-language]");
  await Promise.all([...blocks].map((block) => renderMermaidPreviewForBlock(block)));
}

export async function renderMermaidPreviewForBlock(block: HTMLElement): Promise<void> {
  const language = block.dataset.language?.trim().toLowerCase() ?? "";
  const preview = block.querySelector<HTMLElement>(".code-block__preview");
  const code = block.querySelector<HTMLElement>("pre code");
  const pre = block.querySelector<HTMLElement>("pre[data-id]");
  if (!preview || !code || !pre) return;

  const text = code.textContent ?? "";

  if (!isMermaidLanguage(language) || text.trim() === "") {
    preview.replaceChildren();
    preview.hidden = true;
    delete preview.dataset.renderVersion;
    delete preview.dataset.renderedSignature;
    return;
  }

  // Idempotency guard: several triggers (the node view's own `schedulePreview`,
  // the editor's `onCreate`/`onUpdate`, and the mount effect) can ask to render
  // the same block. Re-rendering identical mermaid source is wasted work and, in
  // tests, would consume a mocked one-shot result out of order. Skip when neither
  // the language nor the source has changed since the last render was started.
  const signature = `${language}\u0000${text}`;
  if (preview.dataset.renderedSignature === signature) return;
  preview.dataset.renderedSignature = signature;

  preview.replaceChildren();
  preview.hidden = false;
  const version = String((Number(preview.dataset.renderVersion ?? "0") + 1) | 0);
  preview.dataset.renderVersion = version;

  try {
    const { svg } = await mermaid.render(pre.dataset.id ?? randomId(), text);
    if (preview.dataset.renderVersion !== version) return;
    // The diagram is third-party markup: it is sanitized and then inserted as
    // parsed nodes, never as an `innerHTML` string.
    const safe = sanitizeMermaidSvg(svg.trim());
    if (!safe) {
      preview.replaceChildren(renderError(new Error("the diagram could not be parsed safely")));
      return;
    }
    preview.replaceChildren(safe);
  } catch (error) {
    if (preview.dataset.renderVersion !== version) return;
    preview.replaceChildren(renderError(error));
  }
}

function renderError(error: unknown): HTMLElement {
  const small = document.createElement("small");
  small.className = "code-block__preview-error";
  small.textContent = `Mermaid render error: ${error instanceof Error ? error.message : String(error)}`;

  const wrapper = document.createElement("p");
  wrapper.appendChild(small);
  return wrapper;
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return `m${crypto.randomUUID().slice(0, 8)}`;
  }
  return `m${Math.random().toString(36).slice(2, 10)}`;
}
