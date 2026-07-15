/**
 * Budget math. Pure and currency-agnostic: plain integer minor units in, plain
 * numbers out. No React, no Drizzle, no Next, no currency symbols/decimals.
 * Input shapes are plain interfaces — build them from DB rows at the edges.
 *
 * Ratios (ringRatios) are the one place floats appear; they are display
 * geometry, not money.
 */

import type { ISODate } from './dates';

export type Side = 'expense' | 'income';

export interface TxnInput {
  id: string;
  categoryId: string;
  /** Integer minor units, unsigned; the category fixes the side. */
  amount: number;
  date: ISODate;
  status: 'planned' | 'actual';
  linkedTransactionId: string | null;
}

export interface CategoryRef {
  id: string;
  type: Side;
}

export interface AmountSummary {
  /** Σ actual transactions. */
  current: number;
  /** Σ planned transactions — linked plans INCLUDED. */
  scheduled: number;
  /** Σ planned transactions not yet linked to an actual — linked plans EXCLUDED. */
  scheduledRemain: number;
}

const zeroSummary = (): AmountSummary => ({ current: 0, scheduled: 0, scheduledRemain: 0 });

/**
 * One pass over a cycle's transactions → totals per side and per category.
 * Every category in `categories` gets an entry (zeros if untouched), so
 * downstream goal math never has to special-case missing summaries.
 */
export function summarizeTransactions(
  txns: TxnInput[],
  categories: CategoryRef[],
): { bySide: Record<Side, AmountSummary>; byCategory: Record<string, AmountSummary> } {
  const sideOf = new Map(categories.map((c) => [c.id, c.type]));
  const bySide: Record<Side, AmountSummary> = { expense: zeroSummary(), income: zeroSummary() };
  const byCategory: Record<string, AmountSummary> = Object.fromEntries(
    categories.map((c) => [c.id, zeroSummary()]),
  );

  for (const txn of txns) {
    const side = sideOf.get(txn.categoryId);
    if (!side) {
      throw new Error(`summarizeTransactions: transaction ${txn.id} references unknown category ${txn.categoryId}`);
    }
    const targets = [bySide[side], byCategory[txn.categoryId]];
    for (const t of targets) {
      if (txn.status === 'actual') {
        t.current += txn.amount;
      } else {
        t.scheduled += txn.amount;
        if (txn.linkedTransactionId === null) t.scheduledRemain += txn.amount;
      }
    }
  }
  return { bySide, byCategory };
}

// ---------------------------------------------------------------------------
// Goal resolution (CLAUDE.md rule 8 — this is the ONE place it happens)
// ---------------------------------------------------------------------------

/** Stored intent. tracksActual carries NO amount — it is computed on read. */
export type GoalIntent = { type: 'fixed'; amount: number } | { type: 'tracksActual' };

export type ResolvedCategoryGoal = GoalIntent;

export interface ResolvedGoals {
  overall: Record<Side, number>;
  byCategory: Record<string, ResolvedCategoryGoal>;
}

/**
 * Rule-level defaults, then cycle overrides where present. Overall and
 * per-category resolve independently. A category with no stored intent
 * anywhere defaults to tracksActual.
 */
export function resolveGoals(input: {
  /** budgetRule.expenseGoal / incomeGoal of the cycle's rule version. */
  ruleGoals: Record<Side, number>;
  /** From categoryGoal rows of that version; missing key = tracksActual. */
  categoryGoals: Record<string, GoalIntent>;
  /** cycleOverride row for this cycleKey, if any; null/absent side = no override. */
  cycleOverride?: Partial<Record<Side, number | null>>;
  /** categoryGoalOverride rows for this cycleKey. */
  categoryGoalOverrides?: Record<string, GoalIntent>;
  /** The categories participating in this cycle. */
  categoryIds: string[];
}): ResolvedGoals {
  const overall: Record<Side, number> = {
    expense: input.cycleOverride?.expense ?? input.ruleGoals.expense,
    income: input.cycleOverride?.income ?? input.ruleGoals.income,
  };
  const byCategory: Record<string, ResolvedCategoryGoal> = {};
  for (const id of input.categoryIds) {
    byCategory[id] =
      input.categoryGoalOverrides?.[id] ?? input.categoryGoals[id] ?? { type: 'tracksActual' };
  }
  return { overall, byCategory };
}

/**
 * The one place a goal intent becomes a number:
 * fixed → its amount; tracksActual → current + scheduledRemain (computed, never stored).
 */
export function categoryGoalAmount(goal: ResolvedCategoryGoal, summary: AmountSummary): number {
  return goal.type === 'fixed' ? goal.amount : summary.current + summary.scheduledRemain;
}

// ---------------------------------------------------------------------------
// The two remaining levels — DISTINCT functions, do not merge (§3d)
// ---------------------------------------------------------------------------

/**
 * Category level: this category vs its own goal.
 * fixed: goal − current (projected: goal − (current + scheduledRemain)).
 * tracksActual: ALWAYS exactly 0, by definition — an explicit branch, because
 * the plain (non-projected) arithmetic would otherwise yield scheduledRemain.
 * Never goes negative for tracksActual; may go negative for fixed.
 */
export function categoryRemaining(
  goal: ResolvedCategoryGoal,
  summary: AmountSummary,
  opts?: { projected?: boolean },
): number {
  if (goal.type === 'tracksActual') return 0;
  const spend = opts?.projected ? summary.current + summary.scheduledRemain : summary.current;
  return goal.amount - spend;
}

/**
 * Overall level: overallGoal − Σ categoryGoalAmount(...). A tracksActual
 * category contributes its actual spend to the Σ, so untracked spending can
 * push this negative even though each such category is individually 0.
 * Negative is a first-class state — never clamped.
 */
export function overallRemaining(
  overallGoal: number,
  goals: Record<string, ResolvedCategoryGoal>,
  summaries: Record<string, AmountSummary>,
): number {
  let allocated = 0;
  for (const [categoryId, goal] of Object.entries(goals)) {
    allocated += categoryGoalAmount(goal, summaries[categoryId] ?? zeroSummary());
  }
  return overallGoal - allocated;
}

// ---------------------------------------------------------------------------
// Ring chart ratio
// ---------------------------------------------------------------------------

export interface RingRatio {
  /** spend / goal, unclamped (may exceed 1). */
  raw: number;
  /** Clamped to [0, 1] for arc geometry. */
  clamped: number;
  isOver: boolean;
}

/**
 * goal semantics (decided):
 * - null  = no goal set → neutral: raw 0, clamped 0, isOver false. A fresh
 *           cycle with spend but no goal must NOT flash "over budget".
 * - 0     = explicitly zero → raw 0, clamped 0, isOver = spend > 0.
 * - else  → raw = spend / goal, isOver = raw > 1.
 * (tracksActual categories never hit the null/0 branches — their goal always equals actual.)
 */
export function ringRatios(input: {
  goal: number | null;
  current: number;
  scheduledRemain: number;
}): { current: RingRatio; projected: RingRatio } {
  return {
    current: ratioOf(input.current, input.goal),
    projected: ratioOf(input.current + input.scheduledRemain, input.goal),
  };
}

function ratioOf(spend: number, goal: number | null): RingRatio {
  if (goal === null) return { raw: 0, clamped: 0, isOver: false };
  if (goal === 0) return { raw: 0, clamped: 0, isOver: spend > 0 };
  const raw = spend / goal;
  return { raw, clamped: Math.min(Math.max(raw, 0), 1), isOver: raw > 1 };
}
