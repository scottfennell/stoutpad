# 17. Mermaid diagram display and SVG hardening

- Status: Accepted
- Date: 2026-12-25
- Issue: #17 (Advanced code editor)

## Context

Issue #17 asks for Mermaid code blocks to "default to chart display when first
rendering, but display a live preview when editing", and asks that Mermaid
rendering stay constrained against script/HTML injection.

The editor seam (ADR 0002) renders fenced code blocks through a node view that
owns its own chrome (header, language field, line numbers, preview). Until now
the block showed the source and the diagram at the same time, and the "Hide
code" button did not actually hide anything: the block body is laid out with
`display: grid`, which beats the user-agent `[hidden]` rule.

The diagram is third-party markup. Mermaid renders it to an SVG string that was
written into the page with `innerHTML`, with Mermaid's default
`securityLevel` left implicit.

## Decision

**Display.** A fenced block whose language is Mermaid (`mermaid`, `mmd`,
`mindmap`) renders as a diagram: the source is collapsed and the diagram is
shown. The source is revealed while the caret is inside that block, so editing
shows the source and the live-updating diagram together; it collapses back to
the diagram when the caret leaves or the editor loses the focus. The
"Show code" / "Hide code" button pins the source open or closed for that block;
hiding the source of the block the caret is in blurs the editor first, so text
is never edited invisibly. Plain code blocks keep the previous behaviour: the
source is visible and the button collapses it. The collapsed source is hidden
with an explicit `.code-block__body[hidden]` rule.

**Hardening.** Mermaid's `securityLevel` is pinned to `strict`, which escapes
diagram text and refuses script and HTML in labels. The rendered SVG is
sanitized again before it is inserted: scripting and embedded-HTML elements
(`script`, `foreignObject`, `iframe`, animation elements) are dropped, event
handler attributes are removed, URLs are limited to safe schemes, and style
content is stripped of `@import` and script URLs. The sanitized markup is
inserted as parsed nodes, never as an `innerHTML` string; a diagram that
cannot be parsed safely shows an error instead of untrusted markup.

## Consequences

- Reading a note shows diagrams instead of walls of Mermaid source; the source
  is one caret move or one button click away.
- The diagram is the only part of the block that is rendered from third-party
  markup, and it cannot execute script in the app.
- The canonical Markdown grammar is untouched (ADR 0003) and no dependency is
  added: the existing TipTap seam and the existing Mermaid dependency are
  reused.
- The "Ideally this would come from 3rd party code editor" part of #17 is not
  addressed here and stays tracked on that issue.
