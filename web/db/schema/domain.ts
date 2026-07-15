import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { authUsers } from './auth';

/**
 * Domain schema. Conventions (see CLAUDE.md):
 * - Money is bigint integer minor units; currency lives on the account only.
 * - Everything scopes to an accountId, never directly to a userId.
 * - Entities that own history archive via `archivedAt`; transactions are a
 *   leaf and hard-delete (rule 4's documented exception).
 * - budgetRule rows are immutable versions; goals ride the version.
 * - cycleKey is ALWAYS the cycle's start date, `YYYY-MM-DD`, for every
 *   boundary strategy. Machine identifier, never a display value.
 */

export const categoryType = pgEnum('category_type', ['expense', 'income']);
export const goalType = pgEnum('goal_type', ['fixed', 'tracksActual']);
export const transactionStatus = pgEnum('transaction_status', ['planned', 'actual']);
// Future strategies ('biweekly', 'nthWeekday', 'payday') are additive enum migrations.
export const boundaryStrategyType = pgEnum('boundary_strategy_type', ['dayOfMonth']);

const CYCLE_KEY_SHAPE = sql.raw(`'^[0-9]{4}-[0-9]{2}-[0-9]{2}$'`);

export const accounts = pgTable(
  'account',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** ISO currency code ('KRW', 'USD'). Symbol/decimals metadata is a code constant. */
    currency: text('currency').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // At most one default account per user, enforced at the DB level.
    uniqueIndex('account_one_default_per_user').on(t.userId).where(sql`${t.isDefault}`),
    index('account_user_idx').on(t.userId),
  ],
);

/** userId-global blueprint (기본 카테고리). No transactions, no archivedAt: edits are plain replaces. */
export const categoryTemplates = pgTable(
  'category_template',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => authUsers.id, { onDelete: 'cascade' }),
    name: text('name').notNull(), // plain string, stamped from i18n at seed time
    emoji: text('emoji').notNull(),
    type: categoryType('type').notNull(),
    isDefault: boolean('is_default').notNull().default(false), // the two Etc rows
    sortOrder: integer('sort_order').notNull(),
  },
  (t) => [index('category_template_user_idx').on(t.userId)],
);

/** accountId-scoped instance; copied from the template at account creation. Never hard-deleted. */
export const categories = pgTable(
  'category',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    emoji: text('emoji').notNull(),
    type: categoryType('type').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    sortOrder: integer('sort_order').notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('category_account_idx').on(t.accountId)],
);

/**
 * Immutable rule versions. An account's rule is the chain of its rows ordered
 * by effectiveFrom. Any change (period, anchor, or goal) closes the current
 * row (sets effectiveTo) and INSERTs a new one whose effectiveFrom is aligned
 * to the next cycle boundary. Non-overlap/contiguity is enforced by the single
 * data-layer function that performs that operation.
 */
export const budgetRules = pgTable(
  'budget_rule',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    strategyType: boundaryStrategyType('strategy_type').notNull().default('dayOfMonth'),
    /** dayOfMonth: 1–31 (clamped per month at computation time). Future strategies use other columns. */
    anchorDay: smallint('anchor_day'),
    /** Rule-level overall goals per side, integer minor units. */
    expenseGoal: bigint('expense_goal', { mode: 'number' }).notNull().default(0),
    incomeGoal: bigint('income_goal', { mode: 'number' }).notNull().default(0),
    effectiveFrom: date('effective_from').notNull(), // inclusive, cycle-boundary aligned
    effectiveTo: date('effective_to'), // exclusive; null = current version
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('budget_rule_account_effective_idx').on(t.accountId, t.effectiveFrom),
    check(
      'budget_rule_day_of_month_anchor',
      sql`${t.strategyType} <> 'dayOfMonth' OR (${t.anchorDay} IS NOT NULL AND ${t.anchorDay} BETWEEN 1 AND 31)`,
    ),
  ],
);

/**
 * Per-category goal defaults for one rule version. Absence of a row means
 * tracksActual (the default state); rows record explicit user intent.
 * tracksActual stores NO amount, ever — it is computed on read.
 */
export const categoryGoals = pgTable(
  'category_goal',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    budgetRuleId: uuid('budget_rule_id')
      .notNull()
      .references(() => budgetRules.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    goalType: goalType('goal_type').notNull(),
    amount: bigint('amount', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('category_goal_rule_category_uq').on(t.budgetRuleId, t.categoryId),
    check(
      'category_goal_amount_matches_type',
      sql`(${t.goalType} = 'fixed' AND ${t.amount} IS NOT NULL) OR (${t.goalType} = 'tracksActual' AND ${t.amount} IS NULL)`,
    ),
  ],
);

/** Overall-goal override for one cycle. Keyed by (accountId, cycleKey); never references a ruleId. */
export const cycleOverrides = pgTable(
  'cycle_override',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    /** The cycle's start date, YYYY-MM-DD. Stable across rule versions. */
    cycleKey: text('cycle_key').notNull(),
    expenseGoal: bigint('expense_goal', { mode: 'number' }), // null = no override for that side
    incomeGoal: bigint('income_goal', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('cycle_override_account_cycle_uq').on(t.accountId, t.cycleKey),
    check('cycle_override_key_shape', sql`${t.cycleKey} ~ ${CYCLE_KEY_SHAPE}`),
  ],
);

/** Per-category goal override for one cycle. Same keying rule as cycleOverride. */
export const categoryGoalOverrides = pgTable(
  'category_goal_override',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    cycleKey: text('cycle_key').notNull(),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    goalType: goalType('goal_type').notNull(),
    amount: bigint('amount', { mode: 'number' }),
  },
  (t) => [
    uniqueIndex('category_goal_override_uq').on(t.accountId, t.cycleKey, t.categoryId),
    check('category_goal_override_key_shape', sql`${t.cycleKey} ~ ${CYCLE_KEY_SHAPE}`),
    check(
      'category_goal_override_amount_matches_type',
      sql`(${t.goalType} = 'fixed' AND ${t.amount} IS NOT NULL) OR (${t.goalType} = 'tracksActual' AND ${t.amount} IS NULL)`,
    ),
  ],
);

/** Phase 1: a label only ("what I paid with"). No balance columns. Archives, never deletes. */
export const paymentMethods = pgTable(
  'payment_method',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    emoji: text('emoji'),
    sortOrder: integer('sort_order').notNull().default(0),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('payment_method_account_idx').on(t.accountId)],
);

/**
 * A leaf entity: hard-deleted (with unlink-survivor), no archivedAt (phase 1).
 * The category fixes the expense/income side; amount is unsigned.
 * planned↔actual completion is a bidirectional 1:1 link; overAmount lives on
 * the actual side only. Link/unlink/no-status-flip invariants are enforced by
 * the data-layer functions.
 */
export const transactions = pgTable(
  'transaction',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => categories.id),
    status: transactionStatus('status').notNull(),
    amount: bigint('amount', { mode: 'number' }).notNull(),
    date: date('date').notNull(),
    title: text('title').notNull(),
    tags: text('tags').array().notNull().default(sql`'{}'::text[]`),
    memo: text('memo').notNull().default(''),
    paymentMethodId: uuid('payment_method_id').references(() => paymentMethods.id, {
      onDelete: 'set null',
    }),
    // set null = the DB half of "deleting one side unlinks the survivor";
    // the data layer also clears the survivor's overAmount.
    linkedTransactionId: uuid('linked_transaction_id')
      .unique()
      .references((): AnyPgColumn => transactions.id, { onDelete: 'set null' }),
    /** Signed actual − planned, set only on the actual side of a linked pair. */
    overAmount: bigint('over_amount', { mode: 'number' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('transaction_account_date_idx').on(t.accountId, t.date),
    index('transaction_category_idx').on(t.categoryId),
    check('transaction_amount_non_negative', sql`${t.amount} >= 0`),
    check(
      'transaction_over_amount_requires_link',
      sql`${t.overAmount} IS NULL OR ${t.linkedTransactionId} IS NOT NULL`,
    ),
  ],
);
