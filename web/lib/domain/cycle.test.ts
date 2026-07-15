import { describe, expect, it } from 'vitest';
import {
  clampDayToMonth,
  getCycleForDate,
  splitCycleIntoWeeks,
  weekIndexForDate,
  type BoundaryStrategy,
  type RuleVersion,
} from './cycle';
import { addDays } from './dates';

const rule = (
  ruleId: string,
  day: number,
  effectiveFrom: string,
  effectiveTo: string | null = null,
): RuleVersion => ({ ruleId, strategy: { type: 'dayOfMonth', day }, effectiveFrom, effectiveTo });

describe('clampDayToMonth', () => {
  it('clamps day 31 to the last day of shorter months', () => {
    expect(clampDayToMonth(2026, 2, 31)).toBe('2026-02-28');
    expect(clampDayToMonth(2024, 2, 31)).toBe('2024-02-29'); // leap year
    expect(clampDayToMonth(2026, 4, 31)).toBe('2026-04-30');
  });

  it('leaves valid days alone', () => {
    expect(clampDayToMonth(2026, 1, 31)).toBe('2026-01-31');
    expect(clampDayToMonth(2026, 2, 15)).toBe('2026-02-15');
  });

  it('rejects days outside 1–31', () => {
    expect(() => clampDayToMonth(2026, 1, 0)).toThrow();
    expect(() => clampDayToMonth(2026, 1, 32)).toThrow();
    expect(() => clampDayToMonth(2026, 1, 1.5)).toThrow();
  });
});

describe('getCycleForDate — dayOfMonth', () => {
  it('day-1 anchor yields calendar months', () => {
    const cycle = getCycleForDate([rule('r1', 1, '2025-01-01')], '2026-07-15');
    expect(cycle).toEqual({
      cycleKey: '2026-07-01',
      start: '2026-07-01',
      end: '2026-08-01',
      ruleId: 'r1',
      isTransition: false,
    });
  });

  it('start is inclusive, end is exclusive around a mid-month anchor', () => {
    const rules = [rule('r1', 25, '2025-01-01')];
    // On the anchor day: a new cycle starts.
    expect(getCycleForDate(rules, '2026-07-25')).toMatchObject({
      start: '2026-07-25',
      end: '2026-08-25',
    });
    // The day before belongs to the previous cycle.
    expect(getCycleForDate(rules, '2026-07-24')).toMatchObject({
      start: '2026-06-25',
      end: '2026-07-25',
    });
  });

  it('cycleKey always equals the cycle start (the contract)', () => {
    const rules = [rule('r1', 25, '2025-01-01')];
    for (const date of ['2026-01-10', '2026-01-25', '2026-02-24', '2026-07-31']) {
      const cycle = getCycleForDate(rules, date);
      expect(cycle.cycleKey).toBe(cycle.start);
    }
  });

  it('spans the Dec→Jan year boundary without breaking', () => {
    const cycle = getCycleForDate([rule('r1', 25, '2025-01-01')], '2026-01-10');
    expect(cycle).toMatchObject({ start: '2025-12-25', end: '2026-01-25' });
  });

  it('clamps a day-31 anchor in short months (both edges)', () => {
    const rules = [rule('r1', 31, '2024-01-01')];
    // Feb 28 IS the (clamped) anchor: a new cycle starts there.
    expect(getCycleForDate(rules, '2026-02-28')).toMatchObject({
      start: '2026-02-28',
      end: '2026-03-31',
    });
    // Feb 27 still belongs to the cycle anchored on Jan 31.
    expect(getCycleForDate(rules, '2026-02-27')).toMatchObject({
      start: '2026-01-31',
      end: '2026-02-28',
    });
    // Leap year: the clamped anchor is Feb 29.
    expect(getCycleForDate(rules, '2024-02-29')).toMatchObject({
      start: '2024-02-29',
      end: '2024-03-31',
    });
    expect(getCycleForDate(rules, '2024-02-28')).toMatchObject({
      start: '2024-01-31',
      end: '2024-02-29',
    });
  });
});

describe('getCycleForDate — rule version transition', () => {
  // A goal-only change: new version, same anchor, effectiveFrom aligned to the
  // next cycle boundary (CLAUDE.md rule 5).
  const versions = [rule('v1', 1, '2025-01-01', '2026-01-01'), rule('v2', 1, '2026-01-01')];

  it('selects the version containing the date, boundaries seam exactly', () => {
    const before = getCycleForDate(versions, '2025-12-31');
    const after = getCycleForDate(versions, '2026-01-01');
    expect(before).toEqual({
      cycleKey: '2025-12-01',
      start: '2025-12-01',
      end: '2026-01-01',
      ruleId: 'v1',
      isTransition: false, // goal-only change: boundaries fixed, nothing clamps
    });
    expect(after).toEqual({
      cycleKey: '2026-01-01',
      start: '2026-01-01',
      end: '2026-02-01',
      ruleId: 'v2',
      isTransition: false,
    });
    // No gap, no overlap: the old version's last cycle ends exactly where the
    // new version's first cycle starts.
    expect(before.end).toBe(after.start);
  });

  it('cycleKey format is identical across versions (stable override keying)', () => {
    const before = getCycleForDate(versions, '2025-06-15');
    const after = getCycleForDate(versions, '2026-06-15');
    expect(before.cycleKey).toBe('2025-06-01');
    expect(after.cycleKey).toBe('2026-06-01');
  });

  it('throws when no version covers the date', () => {
    expect(() => getCycleForDate(versions, '2024-12-31')).toThrow(/no rule version/);
    const closed = [rule('v1', 1, '2025-01-01', '2026-01-01')];
    expect(() => getCycleForDate(closed, '2026-01-01')).toThrow(/no rule version/);
  });

  it('throws on overlapping versions (corrupt rule data)', () => {
    const overlapping = [rule('v1', 1, '2025-01-01', null), rule('v2', 25, '2025-06-01', null)];
    expect(() => getCycleForDate(overlapping, '2025-07-10')).toThrow(/overlap/);
  });
});

describe('getCycleForDate — anchor change clamps to a transition cycle', () => {
  // The regression this guards: day-1 → day-25 anchor change effective at a
  // day-1 boundary (2026-01-01). Unclamped, v2's day-25 arithmetic would claim
  // a cycle starting 2025-12-25 — inside v1's territory — double-counting
  // Dec 25–31 in any date-range query.
  const versions = [rule('v1', 1, '2025-01-01', '2026-01-01'), rule('v2', 25, '2026-01-01')];

  it('produces the partial transition cycle, clamped to the version window', () => {
    const transition = getCycleForDate(versions, '2026-01-10');
    expect(transition).toEqual({
      cycleKey: '2026-01-01', // the CLAMPED start — overrides attach here like any cycle
      start: '2026-01-01',
      end: '2026-01-25',
      ruleId: 'v2',
      isTransition: true,
    });
  });

  it('previously-overlapping dates (Dec 25–31) fall in exactly one cycle: v1 December', () => {
    for (let d = '2025-12-25'; d < '2026-01-01'; d = addDays(d, 1)) {
      expect(getCycleForDate(versions, d)).toMatchObject({
        ruleId: 'v1',
        cycleKey: '2025-12-01',
        start: '2025-12-01',
        end: '2026-01-01',
        isTransition: false,
      });
    }
  });

  it('normal cycles resume after the transition, unclamped', () => {
    expect(getCycleForDate(versions, '2026-01-25')).toEqual({
      cycleKey: '2026-01-25',
      start: '2026-01-25',
      end: '2026-02-25',
      ruleId: 'v2',
      isTransition: false,
    });
  });

  it('no date is double-counted across the transition: cycles partition the timeline', () => {
    // Sweep every day across the seam; group by cycleKey.
    const byKey = new Map<string, { cycle: ReturnType<typeof getCycleForDate>; dates: string[] }>();
    for (let d = '2025-11-01'; d < '2026-03-25'; d = addDays(d, 1)) {
      const cycle = getCycleForDate(versions, d);
      expect(cycle.cycleKey).toBe(cycle.start); // key contract holds when clamped too
      const entry = byKey.get(cycle.cycleKey) ?? { cycle, dates: [] };
      expect(entry.cycle).toEqual(cycle); // every date in a cycle sees identical bounds
      entry.dates.push(d);
      byKey.set(cycle.cycleKey, entry);
    }

    const cycles = [...byKey.values()].sort((a, b) => (a.cycle.start < b.cycle.start ? -1 : 1));
    for (const [i, { cycle, dates }] of cycles.entries()) {
      // A date maps to cycle C iff it lies in C's [start, end): a date-range
      // query for C picks up exactly the dates that mapped to C — no
      // double-counting, no orphans.
      const span: string[] = [];
      for (let d = cycle.start; d < cycle.end; d = addDays(d, 1)) span.push(d);
      expect(dates).toEqual(span);
      // Contiguous seams: no gap, no overlap between adjacent cycles.
      if (i > 0) expect(cycle.start).toBe(cycles[i - 1].cycle.end);
    }
    // The expected sequence around the seam, including the Jan 1–24 transition cycle.
    expect(cycles.map((c) => `${c.cycle.start}..${c.cycle.end}`)).toEqual([
      '2025-11-01..2025-12-01',
      '2025-12-01..2026-01-01',
      '2026-01-01..2026-01-25', // transition
      '2026-01-25..2026-02-25',
      '2026-02-25..2026-03-25',
    ]);
    expect(cycles.map((c) => c.cycle.isTransition)).toEqual([false, false, true, false, false]);
  });

  it('also clamps the closed side: a version ending mid-cycle yields a shortened last cycle', () => {
    // Switch scheduled at a v2 anchor (2025-12-25) instead: v1's December
    // cycle is cut short at its effectiveTo.
    const alt = [rule('v1', 1, '2025-01-01', '2025-12-25'), rule('v2', 25, '2025-12-25')];
    expect(getCycleForDate(alt, '2025-12-20')).toEqual({
      cycleKey: '2025-12-01',
      start: '2025-12-01',
      end: '2025-12-25', // clamped at effectiveTo
      ruleId: 'v1',
      isTransition: true,
    });
    expect(getCycleForDate(alt, '2025-12-25')).toEqual({
      cycleKey: '2025-12-25',
      start: '2025-12-25',
      end: '2026-01-25',
      ruleId: 'v2',
      isTransition: false,
    });
  });
});

describe('getCycleForDate — guards', () => {
  it('rejects malformed or impossible dates', () => {
    const rules = [rule('r1', 1, '2025-01-01')];
    expect(() => getCycleForDate(rules, '2026-1-1')).toThrow(/Invalid ISODate/);
    expect(() => getCycleForDate(rules, '2026-13-01')).toThrow(/Invalid ISODate/);
    expect(() => getCycleForDate(rules, '2026-02-30')).toThrow(/Invalid ISODate/);
    expect(() => getCycleForDate(rules, 'not-a-date')).toThrow(/Invalid ISODate/);
  });

  it('throws an explicit not-implemented error for future strategies', () => {
    const biweekly: RuleVersion = {
      ruleId: 'r1',
      strategy: { type: 'biweekly' } as BoundaryStrategy,
      effectiveFrom: '2025-01-01',
      effectiveTo: null,
    };
    expect(() => getCycleForDate([biweekly], '2026-01-10')).toThrow(/not implemented/);
  });
});

describe('splitCycleIntoWeeks', () => {
  it('splits a Dec→Jan cycle correctly (the legacy year-of-week bug guard)', () => {
    // Cycle [2025-12-25, 2026-01-25); Dec 25 2025 is a Thursday.
    const weeks = splitCycleIntoWeeks('2025-12-25', '2026-01-25');
    expect(weeks).toEqual([
      { weekIndex: 0, start: '2025-12-25', end: '2025-12-28' }, // partial: Thu–Sat
      { weekIndex: 1, start: '2025-12-28', end: '2026-01-04' },
      { weekIndex: 2, start: '2026-01-04', end: '2026-01-11' },
      { weekIndex: 3, start: '2026-01-11', end: '2026-01-18' },
      { weekIndex: 4, start: '2026-01-18', end: '2026-01-25' },
    ]);
    // The week count is the array length — positive and sane across the year
    // boundary (legacy's .week() arithmetic produced -51 here).
    expect(weeks.length).toBe(5);
  });

  it('a mid-week cycle start yields a partial first week', () => {
    // Jul 1 2026 is a Wednesday.
    const weeks = splitCycleIntoWeeks('2026-07-01', '2026-08-01');
    expect(weeks[0]).toEqual({ weekIndex: 0, start: '2026-07-01', end: '2026-07-05' });
    expect(weeks.at(-1)).toEqual({ weekIndex: 4, start: '2026-07-26', end: '2026-08-01' });
    expect(weeks.length).toBe(5);
  });

  it('slices tile the cycle exactly: no gaps, no overlap, clamped to [start, end)', () => {
    for (const [start, end] of [
      ['2025-12-25', '2026-01-25'],
      ['2026-07-01', '2026-08-01'],
      ['2026-02-28', '2026-03-31'],
    ] as const) {
      const weeks = splitCycleIntoWeeks(start, end);
      expect(weeks[0].start).toBe(start);
      expect(weeks.at(-1)!.end).toBe(end);
      for (let i = 1; i < weeks.length; i++) {
        expect(weeks[i].start).toBe(weeks[i - 1].end);
        expect(weeks[i].weekIndex).toBe(i);
      }
    }
  });

  it('count and date→week mapping come from the same array and cannot desync', () => {
    const weeks = splitCycleIntoWeeks('2025-12-25', '2026-01-25');
    const seen = new Set<number>();
    for (let d = '2025-12-25'; d < '2026-01-25'; d = addDays(d, 1)) {
      const idx = weekIndexForDate(weeks, d);
      expect(idx).toBeGreaterThanOrEqual(0);
      expect(idx).toBeLessThan(weeks.length);
      seen.add(idx);
    }
    // Every slice is hit by at least one date: mapping covers exactly the count.
    expect(seen.size).toBe(weeks.length);
  });

  it('respects a non-Sunday week start', () => {
    const weeks = splitCycleIntoWeeks('2026-07-01', '2026-08-01', 1); // Monday
    expect(weeks[0]).toEqual({ weekIndex: 0, start: '2026-07-01', end: '2026-07-06' });
    expect(weeks.length).toBe(5);
  });

  it('rejects an empty cycle and out-of-cycle lookups', () => {
    expect(() => splitCycleIntoWeeks('2026-07-01', '2026-07-01')).toThrow(/empty/);
    const weeks = splitCycleIntoWeeks('2026-07-01', '2026-08-01');
    expect(() => weekIndexForDate(weeks, '2026-08-01')).toThrow(/outside/);
    expect(() => weekIndexForDate(weeks, '2026-06-30')).toThrow(/outside/);
  });
});
