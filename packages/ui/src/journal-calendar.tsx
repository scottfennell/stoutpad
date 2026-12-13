/**
 * The journal calendar: a month grid whose days open (or create) daily notes.
 *
 * Presentational and controlled: the month being shown, "today", the selected
 * day, and the days that already have a note all come in as props, and every
 * interaction is reported through a callback. The day → note identity rule and
 * the grid maths live in `@stout/core` (`core/journal`); this component only
 * renders them.
 *
 * Accessibility: the calendar is a labelled `<section>`; every day is a real
 * `<button>` whose accessible name is the full date ("December 11, 2026"),
 * today carries `aria-current="date"`, and the selected day is exposed with
 * `aria-pressed`. A day that already has a note is marked with a dot and
 * described with `aria-description="Has a note"`, so the marked state never
 * depends on colour alone. Day numbers are visual only — the name comes from
 * the label.
 *
 * See `docs/adr/0013-journal-daily-notes.md`.
 */

import type { ReactElement } from "react";
import {
  JOURNAL_WEEKDAYS,
  buildJournalMonth,
  journalDateLabel,
  journalMonthTitle,
} from "@stout/core";
import { CalendarIcon, ChevronRightIcon } from "./icons.js";

/** Props of {@link JournalCalendar}. */
export interface JournalCalendarProps {
  /** Any date within the month to show. */
  month: Date;
  /** The current date (local time); the day marked as today. */
  today: Date;
  /** The selected day's key (`YYYY-MM-DD`), or `null` when none. */
  selectedKey: string | null;
  /**
   * The day keys that already have a daily note (derived from the loaded
   * note tree). A marked day gets a dot; it stays operable like any other.
   */
  markedKeys: ReadonlySet<string>;
  /** Called with the day's key when a day is clicked. */
  onPick: (dateKey: string) => void;
  /** Called with the first day of the adjacent month on previous/next. */
  onMonthChange: (month: Date) => void;
}

/** The month calendar that drives journal daily notes. */
export function JournalCalendar({
  month,
  today,
  selectedKey,
  markedKeys,
  onPick,
  onMonthChange,
}: JournalCalendarProps): ReactElement {
  const days = buildJournalMonth(month, today, selectedKey);
  const title = journalMonthTitle(month);
  const shift = (delta: number): void =>
    onMonthChange(new Date(month.getFullYear(), month.getMonth() + delta, 1));

  return (
    <section className="journal" aria-label="Journal" data-testid="journal">
      <h2 className="journal__title">
        <CalendarIcon size={13} />
        Journal
      </h2>
      <div className="journal__header">
        <button
          type="button"
          className="journal__nav"
          aria-label="Previous month"
          onClick={() => shift(-1)}
        >
          <ChevronRightIcon size={12} style={{ transform: "rotate(180deg)" }} />
        </button>
        <span className="journal__month" aria-live="polite" data-testid="journal-month">
          {title}
        </span>
        <button
          type="button"
          className="journal__nav"
          aria-label="Next month"
          onClick={() => shift(1)}
        >
          <ChevronRightIcon size={12} />
        </button>
      </div>
      <div className="journal__weekdays" aria-hidden="true">
        {JOURNAL_WEEKDAYS.map((weekday) => (
          <span key={weekday} className="journal__weekday">
            {weekday}
          </span>
        ))}
      </div>
      <div className="journal__grid">
        {days.map((day) => {
          const classes = ["journal__day"];
          if (!day.inMonth) classes.push("journal__day--outside");
          if (day.isToday) classes.push("journal__day--today");
          if (day.isSelected) classes.push("journal__day--selected");
          const marked = markedKeys.has(day.key);
          if (marked) classes.push("journal__day--marked");
          return (
            <button
              key={day.key}
              type="button"
              className={classes.join(" ")}
              aria-label={journalDateLabel(day.key)}
              aria-current={day.isToday ? "date" : undefined}
              aria-pressed={day.isSelected}
              aria-description={marked ? "Has a note" : undefined}
              data-marked={marked ? "true" : undefined}
              onClick={() => onPick(day.key)}
            >
              {day.day}
              {marked && (
                <span className="journal__dot" aria-hidden="true" data-testid="journal-dot" />
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}
