import { describe, expect, it } from "vitest";

import { sanitizeMermaidSvg } from "./mermaid-svg.js";

describe("sanitizeMermaidSvg", () => {
  it("keeps a plain diagram intact", () => {
    const fragment = sanitizeMermaidSvg(
      '<svg viewBox="0 0 10 10"><text x="1" y="2">hello</text></svg>',
    );
    expect(fragment).toBeTruthy();
    const svg = fragment?.querySelector("svg");
    expect(svg?.getAttribute("viewBox")).toBe("0 0 10 10");
    expect(svg?.querySelector("text")?.textContent).toBe("hello");
  });

  it("drops script elements and event handlers", () => {
    const fragment = sanitizeMermaidSvg(
      '<svg onload="alert(1)"><script>alert(1)</script><text>ok</text></svg>',
    );
    expect(fragment?.querySelector("script")).toBeNull();
    expect(fragment?.querySelector("svg")?.getAttribute("onload")).toBeNull();
    expect(fragment?.querySelector("text")?.textContent).toBe("ok");
  });

  it("drops javascript: links but keeps ordinary links", () => {
    const fragment = sanitizeMermaidSvg(
      '<svg><a href="javascript:alert(1)"><text>x</text></a><a href="https://example.com"><text>y</text></a></svg>',
    );
    const links = fragment?.querySelectorAll("a") ?? [];
    expect(links).toHaveLength(2);
    expect(links[0].getAttribute("href")).toBeNull();
    expect(links[1].getAttribute("href")).toBe("https://example.com");
  });

  it("drops embedded html and foreign objects", () => {
    const fragment = sanitizeMermaidSvg(
      '<svg><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject><text>ok</text></svg>',
    );
    expect(fragment?.querySelector("foreignObject")).toBeNull();
    expect(fragment?.querySelector("text")?.textContent).toBe("ok");
  });

  it("strips script urls out of inline styles", () => {
    const fragment = sanitizeMermaidSvg(
      '<svg><style>@import url(evil.css); .a { background: url(javascript:alert(1)); }</style><text>ok</text></svg>',
    );
    const style = fragment?.querySelector("style")?.textContent ?? "";
    expect(style).not.toContain("@import");
    expect(style).not.toContain("javascript:");
    expect(style).toContain(".a");
  });

  it("returns null for markup that is not valid xml", () => {
    expect(sanitizeMermaidSvg("<svg><g></svg>")).toBeNull();
  });
});
