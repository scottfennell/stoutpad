/**
 * Calendar days: the `YYYY-MM-DD` key and its human label.
 *
 * One vocabulary for "a day" across the app. The journal's daily-note
 * identity (`journal/<YYYY-MM-DD>.md`) and the title a freshly created note
 * falls back to both speak it, so the rules live here instead of being
 * written twice.
 *
 * Pure and runtime-agnostic: no clock of its own (the caller passes the date
 * in) and no DOM, so the UI, the tests, and every runtime agree on one rule.
 * The day is the **user's local** calendar day — the same local clock the
 * calendar renders — so "today" matches what the user sees in the browser, in
 * Electron, and in the offline PWA.
 */

/** Month names used for human day labels and month titles (locale-independent). */
export const MONTH_NAMES = [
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
 */
export function dateKey(date: Date): string {
  const year = `${date.getFullYear()}`.padStart(4, "0");
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${year}-${month}-${day}`;
}

/** The parsed pieces of a `YYYY-MM-DD` key, or `null` when it is malformed. */
export function parseDateKey(
  key: string,
): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(key);
  if (match === null) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/**
 * A human label for a calendar day (`December 11, 2026`).
 *
 * A malformed key is returned unchanged: the label is for display, never for
 * identity.
 */
export function humanDateLabel(key: string): string {
  const parsed = parseDateKey(key);
  if (parsed === null) return key;
  const month = MONTH_NAMES[parsed.month - 1] ?? "";
  return `${month} ${parsed.day}, ${parsed.year}`;
}
