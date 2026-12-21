import type { ReactElement } from "react";

export type FormatCommandId = "bold" | "italic" | "heading1" | "heading2" | "heading3" | "paragraph";
export interface FormatCommand { id: FormatCommandId; label: string; hint: string; active: boolean }

export function formatCommands(state: { bold: boolean; italic: boolean; heading: 1 | 2 | 3 | 4 | 5 | 6 | null }): FormatCommand[] {
  return [
    { id: "bold", label: "Bold", hint: "Bold (Ctrl+B)", active: state.bold },
    { id: "italic", label: "Italic", hint: "Italic (Ctrl+I)", active: state.italic },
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
