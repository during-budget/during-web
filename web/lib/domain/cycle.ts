/**
 * Cycle-boundary logic. Pure: no React, no Drizzle, no Next, no Date-now.
 *
 * `getCycleForDate` is the single source of truth for "which cycle does this
 * date belong to and where are its edges" (CLAUDE.md rule 6). Nothing else in
 * the codebase computes cycle boundaries.
 *
 * Conventions:
 * - start inclusive, end exclusive: a cycle covers `[start, end)`.
 * - cycleKey CONTRACT: always the cycle's start date in `YYYY-MM-DD`, for
 *   every boundary strategy. It is derived from `start` (the clamped start,
 *   for a transition cycle) and the two must never diverge. Period-agnostic
 *   and stable across rule versions, which is what lets cycleOverride stay
 *   keyed by (accountId, cycleKey). It is a machine identifier — render
 *   display labels from start/end, never from it.
 * - CLAMPING: a cycle's bounds are clamped to its rule version's validity
 *   window `[effectiveFrom, effectiveTo)`. Goal-only version changes keep
 *   boundaries fixed so nothing clamps; an ANCHOR change moves boundaries,
 *   and clamping is what preserves the core invariant — every date belongs
 *   to exactly one non-overlapping cycle. The clamp produces one explicit
 *   partial "transition cycle" at the seam (flagged `isTransition`), which
 *   is otherwise a normal cycle: rule-default goals apply, and overrides
 *   attach by its (clamped) cycleKey like any other.
 */

import {
  addDays,
  assertISODate,
  dayOfWeek,
  daysInMonth,
  parts,
  toISODate,
  type ISODate,
  type Weekday,
} from './dates';

export type BoundaryStrategy =
  | { type: 'dayOfMonth'; day: number } // "every month, day N" (매월 N일); N clamps per month
  | { type: 'biweekly' } // NOT IMPLEMENTED — semantics are an open product decision
  | { type: 'nthWeekday' } // NOT IMPLEMENTED
  | { type: 'payday' }; // NOT IMPLEMENTED

export interface RuleVersion {
  ruleId: string;
  strategy: BoundaryStrategy;
  /** Inclusive. Always aligned to a cycle boundary (CLAUDE.md rule 5). */
  effectiveFrom: ISODate;
  /** Exclusive. null = the current (open) version. */
  effectiveTo: ISODate | null;
}

export interface Cycle {
  /** The cycle's start date, YYYY-MM-DD. See the contract note above. */
  cycleKey: string;
  start: ISODate; // inclusive
  end: ISODate; // exclusive
  ruleId: string;
  /**
   * True when the bounds were clamped to the rule version's validity window —
   * i.e. this is the shortened transition cycle produced by an anchor change.
   * UI seam for "this cycle is short due to a rule change."
   */
  isTransition: boolean;
}

/**
 * Month-length clamp: the anchor day N lands on min(N, last day of month).
 * (2026, 2, 31) → '2026-02-28'. Also used when re-dating template items into
 * a target month.
 */
export function clampDayToMonth(year: number, month: number, day: number): ISODate {
  if (!Number.isInteger(day) || day < 1 || day > 31) {
    throw new Error(`clampDayToMonth: day must be an integer 1–31, got ${day}`);
  }
  return toISODate(year, month, Math.min(day, daysInMonth(year, month)));
}

/**
 * Single source of truth for cycle boundaries.
 *
 * Exactly one rule version must cover the date (versions are contiguous and
 * non-overlapping because changes always align to the next cycle boundary —
 * CLAUDE.md rules 5/6). Zero or multiple matches indicate corrupted rule data
 * and throw rather than guess.
 */
export function getCycleForDate(rules: RuleVersion[], date: ISODate): Cycle {
  assertISODate(date);

  const matches = rules.filter(
    (r) => r.effectiveFrom <= date && (r.effectiveTo === null || date < r.effectiveTo),
  );
  if (matches.length === 0) {
    throw new Error(`getCycleForDate: no rule version covers ${date}`);
  }
  if (matches.length > 1) {
    throw new Error(
      `getCycleForDate: ${matches.length} rule versions overlap on ${date} (rule data is corrupt)`,
    );
  }
  const rule = matches[0];

  switch (rule.strategy.type) {
    case 'dayOfMonth': {
      const raw = dayOfMonthBounds(rule.strategy.day, date);
      // Clamp to the version's validity window (see CLAMPING in the header).
      const start = raw.start < rule.effectiveFrom ? rule.effectiveFrom : raw.start;
      const end = rule.effectiveTo !== null && rule.effectiveTo < raw.end ? rule.effectiveTo : raw.end;
      return {
        cycleKey: start,
        start,
        end,
        ruleId: rule.ruleId,
        isTransition: start !== raw.start || end !== raw.end,
      };
    }
    case 'biweekly':
    case 'nthWeekday':
    case 'payday':
      throw new Error(`getCycleForDate: boundary strategy '${rule.strategy.type}' is not implemented`);
    default: {
      const exhaustive: never = rule.strategy;
      throw new Error(`getCycleForDate: unknown boundary strategy ${JSON.stringify(exhaustive)}`);
    }
  }
}

/** dayOfMonth: start = latest anchor ≤ date; end = next anchor. Anchors clamp per month. */
function dayOfMonthBounds(anchorDay: number, date: ISODate): { start: ISODate; end: ISODate } {
  const { year, month } = parts(date);

  const anchorIn = (y: number, m: number): ISODate => {
    // Normalize month over/underflow (month 0 → Dec of prev year, 13 → Jan of next).
    const shifted = new Date(Date.UTC(y, m - 1, 1));
    return clampDayToMonth(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, anchorDay);
  };

  const anchorThisMonth = anchorIn(year, month);
  if (date >= anchorThisMonth) {
    return { start: anchorThisMonth, end: anchorIn(year, month + 1) };
  }
  return { start: anchorIn(year, month - 1), end: anchorThisMonth };
}

export interface WeekSlice {
  weekIndex: number; // 0-based
  start: ISODate; // inclusive, clamped to the cycle
  end: ISODate; // exclusive, clamped to the cycle
}

/**
 * Calendar-aligned week slices of `[cycleStart, cycleEnd)`, built by pure date
 * arithmetic — NEVER year-of-week numbers (the legacy Dec→Jan bug,
 * `_docs/domain-reference.md` §3e). First/last slices may be partial; kept.
 *
 * This ONE array is the source for both the week count (`.length`) and the
 * date→week mapping (`weekIndexForDate` on the same array), so the two can
 * never desync.
 */
export function splitCycleIntoWeeks(
  cycleStart: ISODate,
  cycleEnd: ISODate,
  weekStartsOn: Weekday = 0,
): WeekSlice[] {
  assertISODate(cycleStart);
  assertISODate(cycleEnd);
  if (cycleStart >= cycleEnd) {
    throw new Error(`splitCycleIntoWeeks: cycle is empty (${cycleStart} >= ${cycleEnd})`);
  }

  // Floor the cycle start to its week-grid start (e.g. its Sunday).
  const back = (dayOfWeek(cycleStart) - weekStartsOn + 7) % 7;
  let gridStart = addDays(cycleStart, -back);

  const slices: WeekSlice[] = [];
  while (gridStart < cycleEnd) {
    const gridEnd = addDays(gridStart, 7);
    slices.push({
      weekIndex: slices.length,
      start: gridStart < cycleStart ? cycleStart : gridStart,
      end: gridEnd > cycleEnd ? cycleEnd : gridEnd,
    });
    gridStart = gridEnd;
  }
  return slices;
}

/** Lookup in the array `splitCycleIntoWeeks` returned. Throws if the date is outside the cycle. */
export function weekIndexForDate(weeks: WeekSlice[], date: ISODate): number {
  const slice = weeks.find((w) => w.start <= date && date < w.end);
  if (!slice) {
    throw new Error(`weekIndexForDate: ${date} is outside the cycle's week slices`);
  }
  return slice.weekIndex;
}
