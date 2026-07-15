import { describe, expect, it } from 'vitest';
import {
  categoryGoalAmount,
  categoryRemaining,
  overallRemaining,
  resolveGoals,
  ringRatios,
  summarizeTransactions,
  type CategoryRef,
  type TxnInput,
} from './budget-math';

const categories: CategoryRef[] = [
  { id: 'food', type: 'expense' },
  { id: 'transport', type: 'expense' },
  { id: 'etc-expense', type: 'expense' }, // the tracksActual default bucket
  { id: 'salary', type: 'income' },
];

const txn = (partial: Partial<TxnInput> & Pick<TxnInput, 'id' | 'categoryId' | 'amount'>): TxnInput => ({
  date: '2026-07-10',
  status: 'actual',
  linkedTransactionId: null,
  ...partial,
});

describe('summarizeTransactions', () => {
  it('empty cycle: every category and both sides summarize to zero', () => {
    const { bySide, byCategory } = summarizeTransactions([], categories);
    for (const side of ['expense', 'income'] as const) {
      expect(bySide[side]).toEqual({ current: 0, scheduled: 0, scheduledRemain: 0 });
    }
    for (const c of categories) {
      expect(byCategory[c.id]).toEqual({ current: 0, scheduled: 0, scheduledRemain: 0 });
    }
  });

  it('splits current / scheduled / scheduled-remain per side and per category', () => {
    const { bySide, byCategory } = summarizeTransactions(
      [
        txn({ id: 't1', categoryId: 'food', amount: 30_000 }),
        txn({ id: 't2', categoryId: 'food', amount: 20_000, status: 'planned' }),
        txn({ id: 't3', categoryId: 'transport', amount: 10_000, status: 'planned' }),
        txn({ id: 't4', categoryId: 'salary', amount: 2_000_000 }),
      ],
      categories,
    );
    expect(byCategory['food']).toEqual({ current: 30_000, scheduled: 20_000, scheduledRemain: 20_000 });
    expect(byCategory['transport']).toEqual({ current: 0, scheduled: 10_000, scheduledRemain: 10_000 });
    expect(bySide.expense).toEqual({ current: 30_000, scheduled: 30_000, scheduledRemain: 30_000 });
    expect(bySide.income).toEqual({ current: 2_000_000, scheduled: 0, scheduledRemain: 0 });
  });

  it('linking a plan removes it from scheduled-remain but keeps it in the scheduled total', () => {
    const plan = txn({ id: 'plan', categoryId: 'food', amount: 50_000, status: 'planned' });

    const before = summarizeTransactions([plan], categories).byCategory['food'];
    expect(before).toEqual({ current: 0, scheduled: 50_000, scheduledRemain: 50_000 });

    // Completing the plan: a linked actual appears, the plan gains a back-link.
    const after = summarizeTransactions(
      [
        { ...plan, linkedTransactionId: 'act' },
        txn({ id: 'act', categoryId: 'food', amount: 60_000, linkedTransactionId: 'plan' }),
      ],
      categories,
    ).byCategory['food'];
    expect(after).toEqual({ current: 60_000, scheduled: 50_000, scheduledRemain: 0 });
  });

  it('throws on a transaction referencing an unknown category', () => {
    expect(() =>
      summarizeTransactions([txn({ id: 't1', categoryId: 'ghost', amount: 1 })], categories),
    ).toThrow(/unknown category/);
  });
});

describe('resolveGoals', () => {
  it('rule defaults, then overrides; overall and per-category independent', () => {
    const resolved = resolveGoals({
      ruleGoals: { expense: 500_000, income: 300_000 },
      categoryGoals: {
        food: { type: 'fixed', amount: 100_000 },
        transport: { type: 'fixed', amount: 50_000 },
      },
      cycleOverride: { expense: 450_000 }, // income side untouched
      categoryGoalOverrides: { food: { type: 'tracksActual' } },
      categoryIds: ['food', 'transport', 'etc-expense'],
    });
    expect(resolved.overall).toEqual({ expense: 450_000, income: 300_000 });
    expect(resolved.byCategory['food']).toEqual({ type: 'tracksActual' }); // override wins
    expect(resolved.byCategory['transport']).toEqual({ type: 'fixed', amount: 50_000 });
    expect(resolved.byCategory['etc-expense']).toEqual({ type: 'tracksActual' }); // absent = default
  });

  it('a null override side falls back to the rule goal', () => {
    const resolved = resolveGoals({
      ruleGoals: { expense: 500_000, income: 300_000 },
      categoryGoals: {},
      cycleOverride: { expense: null },
      categoryIds: [],
    });
    expect(resolved.overall.expense).toBe(500_000);
  });

  it('no overrides at all: rule defaults pass through', () => {
    const resolved = resolveGoals({
      ruleGoals: { expense: 500_000, income: 0 },
      categoryGoals: { food: { type: 'fixed', amount: 100_000 } },
      categoryIds: ['food'],
    });
    expect(resolved.overall).toEqual({ expense: 500_000, income: 0 });
    expect(resolved.byCategory['food']).toEqual({ type: 'fixed', amount: 100_000 });
  });
});

describe('categoryGoalAmount', () => {
  it('fixed → its amount; tracksActual → current + scheduledRemain, computed on read', () => {
    const summary = { current: 150_000, scheduled: 80_000, scheduledRemain: 50_000 };
    expect(categoryGoalAmount({ type: 'fixed', amount: 300_000 }, summary)).toBe(300_000);
    expect(categoryGoalAmount({ type: 'tracksActual' }, summary)).toBe(200_000);
  });
});

describe('categoryRemaining (category level — distinct from overall)', () => {
  const summary = { current: 120_000, scheduled: 40_000, scheduledRemain: 30_000 };

  it('fixed: goal − current, projected subtracts scheduled-remain too, may go negative', () => {
    expect(categoryRemaining({ type: 'fixed', amount: 200_000 }, summary)).toBe(80_000);
    expect(categoryRemaining({ type: 'fixed', amount: 200_000 }, summary, { projected: true })).toBe(50_000);
    expect(categoryRemaining({ type: 'fixed', amount: 100_000 }, summary)).toBe(-20_000);
  });

  it('tracksActual: ALWAYS exactly 0 — plain and projected, even with heavy spend', () => {
    expect(categoryRemaining({ type: 'tracksActual' }, summary)).toBe(0);
    expect(categoryRemaining({ type: 'tracksActual' }, summary, { projected: true })).toBe(0);
    const heavy = { current: 9_999_999, scheduled: 500_000, scheduledRemain: 500_000 };
    expect(categoryRemaining({ type: 'tracksActual' }, heavy)).toBe(0);
  });
});

describe('overallRemaining (overall level — where negatives happen)', () => {
  it('tracksActual dual property: 0 at category level, yet its spend drives overall negative', () => {
    // The "남은 목표 −100,000원" state: overall goal 400k, food fixed 300k,
    // etc (tracksActual) spends 150k actual + 50k outstanding plan = 200k.
    const goals = {
      food: { type: 'fixed', amount: 300_000 } as const,
      'etc-expense': { type: 'tracksActual' } as const,
    };
    const summaries = {
      food: { current: 200_000, scheduled: 0, scheduledRemain: 0 },
      'etc-expense': { current: 150_000, scheduled: 50_000, scheduledRemain: 50_000 },
    };

    // Category level: the tracksActual bucket is individually 0…
    expect(categoryRemaining(goals['etc-expense'], summaries['etc-expense'])).toBe(0);
    // …while contributing its actual spend (200k) to Σ(category goals):
    expect(overallRemaining(400_000, goals, summaries)).toBe(-100_000);
  });

  it('over-allocated fixed goals also go negative, never clamped', () => {
    const goals = {
      food: { type: 'fixed', amount: 300_000 } as const,
      transport: { type: 'fixed', amount: 250_000 } as const,
    };
    expect(overallRemaining(500_000, goals, {})).toBe(-50_000);
  });

  it('empty cycle: only fixed goals count; tracksActual contributes 0', () => {
    const goals = {
      food: { type: 'fixed', amount: 100_000 } as const,
      'etc-expense': { type: 'tracksActual' } as const,
    };
    expect(overallRemaining(400_000, goals, {})).toBe(300_000);
  });
});

describe('ringRatios', () => {
  it('goal null (not set): neutral — never flashes over-budget, even with spend', () => {
    const { current, projected } = ringRatios({ goal: null, current: 120_000, scheduledRemain: 30_000 });
    expect(current).toEqual({ raw: 0, clamped: 0, isOver: false });
    expect(projected).toEqual({ raw: 0, clamped: 0, isOver: false });
  });

  it('goal explicitly 0: isOver only when there is spend', () => {
    expect(ringRatios({ goal: 0, current: 1, scheduledRemain: 0 }).current.isOver).toBe(true);
    expect(ringRatios({ goal: 0, current: 0, scheduledRemain: 0 }).current.isOver).toBe(false);
    // No spend yet, but an outstanding plan: projected is over, current is not.
    const ratios = ringRatios({ goal: 0, current: 0, scheduledRemain: 5_000 });
    expect(ratios.current.isOver).toBe(false);
    expect(ratios.projected.isOver).toBe(true);
  });

  it('normal goal: raw unclamped, clamped capped at 1, isOver above 100% only', () => {
    const over = ringRatios({ goal: 100_000, current: 150_000, scheduledRemain: 0 });
    expect(over.current).toEqual({ raw: 1.5, clamped: 1, isOver: true });

    const exact = ringRatios({ goal: 100_000, current: 100_000, scheduledRemain: 0 });
    expect(exact.current).toEqual({ raw: 1, clamped: 1, isOver: false });

    const partial = ringRatios({ goal: 100_000, current: 50_000, scheduledRemain: 60_000 });
    expect(partial.current).toEqual({ raw: 0.5, clamped: 0.5, isOver: false });
    expect(partial.projected.raw).toBeCloseTo(1.1);
    expect(partial.projected.clamped).toBe(1);
    expect(partial.projected.isOver).toBe(true);
  });
});
