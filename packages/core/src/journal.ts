import type { NoteNode } from "./note-tree.js";

/**
 * Journal daily notes: the date → note identity rule.
 *
 * Stout's journal is a calendar in the contextual utilities panel: picking a day
 * opens that day's note, creating it when it does not exist yet. This module is
 * the pure half of that feature — it owns the **identity** of a daily note (which
 * backing file holds which calendar day) and the month grid the calendar
 * renders. It is runtime-agnostic (no DOM, and no clock of its own: the caller
 * passes the dates in), so the UI, the tests, and any other runtime all agree on
 * one rule.
 *
 * The identity rule is deliberately simple and reversible:
 *
 * - A daily note is a leaf note at `journal/<YYYY-MM-DD>.md`, i.e. under the
 *   `journal` folder note (which is created on demand the first time a day is
 *   picked).
 * - The key is the calendar day in the **user's local time zone** — the same
 *   local clock the calendar renders — so "today" matches what the user sees and
 *   a day means the same thing in the browser, Electron, and the offline PWA.
 * - The file name stays ISO-shaped (`2026-12-11.md`) so the daily notes sort
 *   chronologically in the note tree.
 */

/** Tree identity of the folder that holds the daily notes. */
export const JOURNAL_FOLDER = "journal" as const;

/** The identity prefix every daily note shares (`journal/`). */
const JOURNAL_PATH_PREFIX = `${JOURNAL_FOLDER}/`;

/** Weekday header labels, Monday first (the grid's column order). */
export const JOURNAL_WEEKDAYS = [
  "Mo",
  "Tu",
  "We",
  "Th",
  "Fr",
  "Sa",
  "Su",
] as const;

/** Month names used for the calendar's title (locale-independent). */
export const JOURNAL_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

/**
 * The calendar-day key (`YYYY-MM-DD`) for a date, in local time.
 *
 * Local rather than UTC on purpose: a journal day is the day the user lives in,
 * so a note written at 23:30 local belongs to that local day.
 */
export function journalDateKey(date: Date): string {
  const year = `${date.getFullYear()}`.padStart(4, "0");
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/**
 * The note path (tree identity) that backs the daily note of `dateKey`.
 *
 * `journalDateKey` output is the identity suffix, so the same key always maps
 * to the same note — picking a day twice opens the same note.
 */
export function journalNotePath(dateKey: string): string {
  return `${JOURNAL_FOLDER}/${dateKey}`;
}

/**
 * The day keys that **already have** a daily note in the tree.
 *
 * A day is marked when the tree holds the identity `journal/<YYYY-MM-DD>` — the
 * very rule `journalNotePath` maps a day to. The marker is therefore exact: a
 * marked day is a day that can be opened without creating anything, and an
 * unmarked day is one the user has not written on.
 *
 * Pure and runtime-agnostic: it reads the already-loaded tree (no request, no
 * clock), so it stays in step with the tree the UI already has.
 */
export function journalMarkedDays(root: NoteNode): Set<string> {
  const marked = new Set<string>();
  const visit = (node: NoteNode): void => {
    for (const child of node.children) {
      if (child.path.startsWith(JOURNAL_PATH_PREFIX)) {
        const key = child.path.slice(JOURNAL_PATH_PREFIX.length);
        // Only a well-formed day key counts: the `journal` folder itself and
        // any other note under it are not daily notes.
        if (parseJournalDateKey(key) !== null) marked.add(key);
      }
      visit(child);
    }
  };
  visit(root);
  return marked;
}

/**
 * A human label for a calendar day (`December 11, 2026`), used for the day's
 * accessible name.
 */
export function journalDateLabel(dateKey: string): string {
  const parsed = parseJournalDateKey(dateKey);
  if (parsed === null) return dateKey;
  const month = JOURNAL_MONTH_NAMES[parsed.month - 1] ?? "";
  return `${month} ${parsed.day}, ${parsed.year}`;
}

/** The parsed pieces of a `YYYY-MM-DD` key, or `null` when it is malformed. */
export function parseJournalDateKey(
  dateKey: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(dateKey);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/** The first day of `date`'s month, at local midnight. */
export function journalMonthStart(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

/** The title of the calendar month (`December 2026`). */
export function journalMonthTitle(month: Date): string {
  const name = JOURNAL_MONTH_NAMES[month.getMonth()] ?? "";
  return `${name} ${month.getFullYear()}`;
}

/** One cell of the calendar's month grid. */
export interface JournalDay {
  /** The calendar-day key (`YYYY-MM-DD`). */
  key: string;
  /** Day of the month (1-31). */
  day: number;
  /** `false` for the days borrowed from the adjacent months. */
  inMonth: boolean;
  /** `true` when the day is today, in local time. */
  isToday: boolean;
  /** `true` when the day is the currently selected one. */
  isSelected: boolean;
}

/**
 * Build the six-week grid of days for `month`'s month.
 *
 * The grid always starts on the Monday of the week containing the first of the
 * month and covers 42 days, so the calendar never changes height between
 * months. Days outside the month are included (and marked `inMonth: false`) so
 * the leading and trailing weeks stay aligned.
 */
export function buildJournalMonth(
  month: Date,
  today: Date,
  selectedKey: string | null,
): JournalDay[] {
  const first = journalMonthStart(month);
  // Monday-first offset: `getDay()` is Sunday-first (0 = Sunday).
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  const todayKey = journalDateKey(today);
  const days: JournalDay[] = [];
  for (let index = 0; index < 42; index += 1) {
    const date = new Date(
      start.getFullYear(),
      start.getMonth(),
      start.getDate() + index,
    );
    const key = journalDateKey(date);
    days.push({
      key,
      day: date.getDate(),
      inMonth: date.getMonth() === month.getMonth(),
      isToday: key === todayKey,
      isSelected: key === selectedKey,
    });
  }
  return days;
}

/**
 * The initial Markdown of a new daily note: frontmatter (`title` as the human
 * date, `created`/`updated` as the day key) plus a matching heading.
 *
 * Written in the canonical serializer's key order, so it round-trips
 * byte-identically through `canonicalizeMarkdown`. Sent as the optional
 * `content` of the create mutation; without it the note would start as the
 * file-name-derived `# 2026 12 11`.
 */
export function journalNoteContent(dateKey: string): string {
  const label = journalDateLabel(dateKey);
  return `---\ntitle: ${label}\ncreated: ${dateKey}\nupdated: ${dateKey}\n---\n\n# ${label}\n`;
}
