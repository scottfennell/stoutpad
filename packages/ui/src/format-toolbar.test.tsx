import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormatToolbar, formatCommands } from "./format-toolbar.js";

afterEach(cleanup);
describe("FormatToolbar", () => {
  it("renders accessible buttons with active states and dispatches commands", () => {
    const commands = formatCommands({ bold: true, italic: false, heading: 2 });
    const onCommand = vi.fn();
    render(<FormatToolbar commands={commands} onCommand={onCommand} position={{ left: 10, top: 20 }} />);
    expect(screen.getByRole("toolbar", { name: "Text formatting" })).toBeTruthy();
    for (const command of commands) {
      const button = screen.getByRole("button", { name: command.label });
      expect(button.getAttribute("aria-pressed")).toBe(String(command.active));
      expect(button.getAttribute("data-format-command")).toBe(command.id);
      fireEvent.click(button);
      expect(onCommand).toHaveBeenLastCalledWith(command.id);
    }
  });
  it("prevents mousedown from stealing the selection", () => {
    render(<FormatToolbar commands={formatCommands({ bold: false, italic: false, heading: null })} onCommand={() => {}} />);
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    fireEvent(screen.getByRole("button", { name: "Bold" }), event);
    expect(event.defaultPrevented).toBe(true);
  });
  it("offers strikethrough and highlight with their own active states", () => {
    const commands = formatCommands({
      bold: false,
      italic: false,
      strikethrough: true,
      highlight: false,
      heading: null,
    });
    expect(commands.find((command) => command.id === "strikethrough")?.active).toBe(true);
    expect(commands.find((command) => command.id === "highlight")?.active).toBe(false);
  });

  it("reports underline state and its Markdown hint", () => {
    const { rerender } = render(<FormatToolbar commands={formatCommands({ bold: false, italic: false, underline: false, heading: null })} onCommand={() => {}} />);
    const button = screen.getByRole("button", { name: "Underline" });
    expect(button.getAttribute("title")).toBe("Underline (++text++)");
    expect(button.getAttribute("aria-pressed")).toBe("false");
    rerender(<FormatToolbar commands={formatCommands({ bold: false, italic: false, underline: true, heading: null })} onCommand={() => {}} />);
    expect(button.getAttribute("aria-pressed")).toBe("true");
  });

  it("marks paragraph only when no heading is active", () => {
    expect(formatCommands({ bold: false, italic: true, heading: 4 }).every((c) => c.id !== "paragraph" || !c.active)).toBe(true);
    expect(formatCommands({ bold: false, italic: false, heading: null }).at(-1)?.active).toBe(true);
  });
});
