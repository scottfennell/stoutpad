import type { ReactElement } from "react";

export type FormatCommandId =
  | "bold"
  | "italic"
  | "strikethrough"
  | "highlight"
  | "underline"
  | "heading1"
  | "heading2"
  | "heading3"
  | "paragraph";
export interface FormatCommand { id: FormatCommandId; label: string; hint: string; active: boolean }

/**
 * The editor state the toolbar renders its active states from.
 *
 * The emphasis marks combine (ADR 0020), so more than one of them can be
 * active for a selection; the block type is reported separately.
 */
export interface FormatState {
  bold: boolean;
  italic: boolean;
  strikethrough?: boolean;
  highlight?: boolean;
  underline?: boolean;
  heading: 1 | 2 | 3 | 4 | 5 | 6 | null;
}

export function formatCommands(state: FormatState): FormatCommand[] {
  return [
    { id: "bold", label: "Bold", hint: "Bold (Ctrl+B)", active: state.bold },
    { id: "italic", label: "Italic", hint: "Italic (Ctrl+I)", active: state.italic },
    { id: "strikethrough", label: "Strikethrough", hint: "Strikethrough (~~text~~)", active: state.strikethrough ?? false },
    { id: "highlight", label: "Highlight", hint: "Highlight (==text==)", active: state.highlight ?? false },
    { id: "underline", label: "Underline", hint: "Underline (++text++)", active: state.underline ?? false },
    ...([1, 2, 3] as const).map((level) => ({ id: `heading${level}` as const, label: `Heading ${level}`, hint: `Heading ${level}`, active: state.heading === level })),
    { id: "paragraph", label: "Paragraph", hint: "Paragraph", active: state.heading === null },
  ];
}

export function FormatToolbar({ commands, onCommand, position }: {
  commands: FormatCommand[];
  onCommand: (id: FormatCommandId) => void;
  position?: { left: number; top: number };
}): ReactElement {
  return <div role="toolbar" aria-label="Text formatting" data-testid="format-toolbar" className="format-toolbar"
    style={position ? { position: "fixed", ...position } : undefined}>
    {commands.map((command) => <button key={command.id} type="button" aria-pressed={command.active}
      data-format-command={command.id} title={command.hint}
      onMouseDown={(event) => event.preventDefault()} onClick={() => onCommand(command.id)}>{command.label}</button>)}
  </div>;
}
