import { describe, expect, it } from "vitest";
import { canonicalizeMarkdown } from "./markdown.js";
import type { NoteNode } from "./note-tree.js";
import {
  JOURNAL_FOLDER,
  JOURNAL_WEEKDAYS,
  buildJournalMonth,
  journalDateKey,
  journalDateLabel,
  journalMarkedDays,
  journalMonthStart,
  journalMonthTitle,
  journalNoteContent,
  journalNotePath,
  parseJournalDateKey,
} from "./journal.js";

describe("journal identity", () => {
  it("keys a date by its local calendar day", () => {
    expect(journalDateKey(new Date(2026, 11, 11))).toBe("2026-12-11");
    expect(journalDateKey(new Date(2026, 0, 5))).toBe("2026-01-05");
    expect(journalDateKey(new Date(2026, 8, 9))).toBe("2026-09-09");
  });

  it("maps a day key to the daily note's identity", () => {
    expect(journalNotePath("2026-12-11")).toBe(`${JOURNAL_FOLDER}/2026-12-11`);
  });

  it("is stable: the same day always maps to the same note", () => {
    expect(journalNotePath(journalDateKey(new Date(2026, 11, 11, 23, 59)))).toBe(
      journalNotePath(journalDateKey(new Date(2026, 11, 11, 0, 1))),
    );
  });

  it("labels a day for assistive technology", () => {
    expect(journalDateLabel("2026-12-11")).toBe("December 11, 2026");
    expect(journalDateLabel("2026-01-05")).toBe("January 5, 2026");
  });

  it("passes an unparsable key through unchanged", () => {
    expect(journalDateLabel("not-a-date")).toBe("not-a-date");
    expect(parseJournalDateKey("not-a-date")).toBeNull();
    expect(parseJournalDateKey("2026-13-01")).toBeNull();
    expect(parseJournalDateKey("2026-12-11")).toEqual({
      year: 2026,
      month: 12,
      day: 11,
    });
  });
});

describe("journal month grid", () => {
  const december = new Date(2026, 11, 1);

  it("starts on the Monday of the first week's week", () => {
    // December 1, 2026 is a Tuesday, so the grid starts on November 30.
    const days = buildJournalMonth(december, new Date(2026, 11, 11), null);
    expect(days).toHaveLength(42);
    expect(days[0]?.key).toBe("2026-11-30");
    expect(days[0]?.inMonth).toBe(false);
    expect(days[1]?.key).toBe("2026-12-01");
    expect(days[1]?.inMonth).toBe(true);
  });

  it("covers every day of the month exactly once", () => {
    const days = buildJournalMonth(december, new Date(2026, 11, 11), null);
    const inMonth = days.filter((day) => day.inMonth);
    expect(inMonth).toHaveLength(31);
    expect(inMonth[0]?.key).toBe("2026-12-01");
    expect(inMonth[30]?.key).toBe("2026-12-31");
  });

  it("marks today and the selected day", () => {
    const days = buildJournalMonth(december, new Date(2026, 11, 11), "2026-12-25");
    expect(days.filter((day) => day.isToday).map((day) => day.key)).toEqual([
      "2026-12-11",
    ]);
    expect(days.filter((day) => day.isSelected).map((day) => day.key)).toEqual([
      "2026-12-25",
    ]);
  });

  it("keeps a constant six-week height across months", () => {
    const february = buildJournalMonth(new Date(2026, 1, 1), new Date(2026, 1, 5), null);
    expect(february).toHaveLength(42);
    // February 2026 starts on a Sunday, so the grid starts on January 26.
    expect(february[0]?.key).toBe("2026-01-26");
  });

  it("exposes the Monday-first weekday header order", () => {
    expect(JOURNAL_WEEKDAYS[0]).toBe("Mo");
    expect(JOURNAL_WEEKDAYS[6]).toBe("Su");
  });

  it("names the month and its first day", () => {
    expect(journalMonthTitle(december)).toBe("December 2026");
    expect(journalMonthStart(new Date(2026, 11, 17)).getDate()).toBe(1);
  });
});

describe("journalNoteContent", () => {
  it("seeds a readable title, day frontmatter, and a matching heading", () => {
    expect(journalNoteContent("2026-12-11")).toBe(
      "---\ntitle: December 11, 2026\ncreated: 2026-12-11\nupdated: 2026-12-11\n---\n\n# December 11, 2026\n",
    );
  });

  it("is already canonical, so saving it does not rewrite it", () => {
    const content = journalNoteContent("2026-01-05");
    expect(canonicalizeMarkdown(content)).toBe(content);
  });
});

describe("journalMarkedDays", () => {
  const leaf = (path: string, title: string): NoteNode => ({
    path,
    title,
    file: `${path}.md`,
    kind: "leaf",
    children: [],
  });

  it("marks exactly the days that have a daily note", () => {
    const root: NoteNode = {
      path: "",
      title: "Home",
      file: null,
      kind: "parent",
      children: [
        {
          path: "journal",
          title: "Journal",
          file: "journal/_index.md",
          kind: "parent",
          children: [
            leaf("journal/2026-12-10", "December 10, 2026"),
            leaf("journal/2026-12-11", "December 11, 2026"),
          ],
        },
        leaf("journal-notes", "Journal notes"),
      ],
    };

    expect([...journalMarkedDays(root)].sort()).toEqual([
      "2026-12-10",
      "2026-12-11",
    ]);
  });

  it("marks nothing when the journal folder holds no daily note", () => {
    const root: NoteNode = {
      path: "",
      title: "Home",
      file: null,
      kind: "parent",
      children: [leaf("journal", "Journal")],
    };

    expect(journalMarkedDays(root).size).toBe(0);
  });

  it("ignores notes under the journal folder that are not day keys", () => {
    const root: NoteNode = {
      path: "",
      title: "Home",
      file: null,
      kind: "parent",
      children: [
        {
          path: "journal",
          title: "Journal",
          file: "journal/_index.md",
          kind: "parent",
          children: [
            leaf("journal/2026-12-10", "December 10, 2026"),
            leaf("journal/2026-12-10/draft", "Draft"),
            leaf("journal/notes", "Notes"),
          ],
        },
      ],
    };

    expect([...journalMarkedDays(root)]).toEqual(["2026-12-10"]);
  });
});
