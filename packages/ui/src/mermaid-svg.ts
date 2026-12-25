/**
 * SVG hardening for the Mermaid preview (issue #17).
 *
 * Mermaid renders a diagram to an SVG string that the editor inserts into the
 * page. Mermaid's own `securityLevel: "strict"` escapes diagram text and
 * refuses scripts, but the result is still third-party markup that lands in
 * the DOM, so it is sanitized once more here before insertion: scripting and
 * embedded-HTML elements are dropped, event handlers are removed and URLs are
 * limited to safe schemes. The sanitized markup is inserted as parsed nodes,
 * never as an `innerHTML` string.
 */

/** Elements that can execute code or embed a foreign document. */
const FORBIDDEN_ELEMENTS = new Set([
  "script",
  "foreignobject",
  "iframe",
  "embed",
  "object",
  "animate",
  "animatetransform",
  "animatemotion",
  "set",
  "handler",
  "audio",
  "video",
]);

/** Attributes that carry a URL and therefore need a scheme check. */
const URL_ATTRIBUTES = new Set([
  "href",
  "src",
  "from",
  "to",
  "values",
  "attributevalue",
]);

/** URL schemes a diagram is allowed to link to. */
const SAFE_URL = /^(?:https?:|mailto:|tel:|#|\/|\.\/|\.\.\/)/i;

/** CSS that can run script in some engines. */
const DANGEROUS_CSS = /javascript:|expression\s*\(/i;

/**
 * Parse `svg`, strip everything that could execute, and return the safe
 * nodes. Returns `null` when the markup cannot be parsed as XML, so the
 * caller can show an error instead of untrusted markup.
 */
export function sanitizeMermaidSvg(svg: string): DocumentFragment | null {
  if (typeof DOMParser === "undefined") return null;

  let parsed: Document;
  try {
    parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  } catch {
    return null;
  }

  const root = parsed.documentElement;
  if (!root) return null;
  if (root.nodeName.toLowerCase() === "parsererror") return null;
  if (parsed.querySelector("parsererror")) return null;

  sanitizeElement(root);

  const fragment = document.createDocumentFragment();
  fragment.append(document.importNode(root, true));
  return fragment;
}

function sanitizeElement(element: Element): void {
  sanitizeAttributes(element);

  for (const child of [...element.children]) {
    const tag = child.tagName.toLowerCase();
    if (FORBIDDEN_ELEMENTS.has(tag)) {
      child.remove();
      continue;
    }
    if (tag === "style") {
      child.textContent = sanitizeStyle(child.textContent ?? "");
    }
    sanitizeElement(child);
  }
}

function sanitizeAttributes(element: Element): void {
  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase();
    const value = attribute.value.trim();

    // Event handlers (`onclick`, `onload`, ...) never survive.
    if (name.startsWith("on")) {
      element.removeAttribute(attribute.name);
      continue;
    }
    if (name === "style") {
      if (DANGEROUS_CSS.test(value)) element.removeAttribute(attribute.name);
      continue;
    }
    if (name.endsWith(":href") || URL_ATTRIBUTES.has(name)) {
      if (!SAFE_URL.test(value)) element.removeAttribute(attribute.name);
      continue;
    }
    if (DANGEROUS_CSS.test(value)) element.removeAttribute(attribute.name);
  }
}

function sanitizeStyle(css: string): string {
  return css
    .replace(/@import[^;]*;?/gi, "")
    .replace(/javascript:/gi, "")
    .replace(/expression\s*\(/gi, "");
}
