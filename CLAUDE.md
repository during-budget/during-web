# CLAUDE.md

Guidance for working in this repository. Read this before writing code. The distilled facts about the
legacy app live in `_docs/domain-reference.md`; read that too before touching the data model.

## What this project is

A budget-first personal finance app. The core idea: a user keeps one or more **accounts** (think
"For daily life", "For travel"), each account has its own currency and its own categories, and within an
account a user defines a **recurring budget rule** (monthly or biweekly). Each **cycle** has an overall
goal and per-category goals, and specific cycles can **override** those goals. The hard part of this app
is not CRUD, it is the correctness of cycle boundaries and budget math. Treat that logic as the crown jewels.

## Stack

- Next.js (App Router), fullstack. Server Actions / Route Handlers, no separate backend.
- Neon Postgres (serverless) + Drizzle ORM.
- NextAuth for auth (google / kakao / naver).
- Deployed on Vercel. Use Neon's pooled connection endpoint.
- No Redis, no cron, no in-app-purchase, no Mongoose. If a task seems to need one of these, stop and raise it with me first.

---

## Terminology: the legacy "planned" trap (read first)

The legacy code and this app use "planned" to mean **opposite** things. Getting this wrong silently puts
a goal amount where a transaction total belongs. Always translate legacy terms through this table:

| Concept                                    | Legacy term                    | Korean UI | New-app term                       |
| ------------------------------------------ | ------------------------------ | --------- | ---------------------------------- |
| A realized transaction                     | `isCurrent: true` / "current"  | 현재내역  | transaction `status: actual`       |
| An upcoming transaction                    | `isCurrent: false` / "scheduled" | 예정내역 | transaction `status: planned`     |
| The target amount for a cycle/category     | `amountPlanned` / "planned"    | 목표      | **goal**                           |
| One month's budget instance                | "budget"                       | —         | **cycle**                          |
| The reusable template a cycle copies from  | "basic budget" / 기본 예산     | —         | **budget rule** / template         |
| User's editable default category set       | user `categories` array        | 기본 카테고리 | `categoryTemplate` (userId-global) |
| The category actually used in a cycle      | budget `categories` subdoc     | 카테고리  | `category` (accountId-scoped)      |

**In the new app, "planned" = an upcoming transaction. A target is always a "goal," never "planned."**

---

## Non-negotiable architectural rules

These encode decisions already made. Do not relitigate them in code without asking.

### 1. Account is the container. Everything scopes to an account.
An `account` owns its currency, its categories, its budget rules, and its transactions. Two accounts
never mix: sums, goals, and category lists are always within a single account. `budgetRule`, `category`,
`transaction`, and `paymentMethod` all belong to an `accountId`, not directly to a userId. A user has
many accounts and exactly one **default account**, and is never in a zero-account state.

### 2. No cross-currency math. Ever.
Each account has exactly one currency. Sums only ever add same-currency amounts. No exchange-rate
conversion, no cross-account total. Explicit non-goal. If a task implies converting or summing across
currencies, stop and raise it.

### 3. Money is stored as integer minor units, formatted at the edge.
Store amounts as integers in the currency's smallest unit (KRW: 1 = 1원, decimals 0; USD: 1 = 1 cent,
decimals 2). Never use floats for money. Calculation code stays currency-agnostic: plain integer
arithmetic, never looking at symbols or decimals. A single currency-aware formatter, reading a currency
metadata table `{ KRW: {symbol, decimals:0}, USD: {symbol, decimals:2}, ... }`, is the only place that
turns a stored integer into a displayed string.

### 4. Nothing with history is hard-deleted. Archive instead.
This app does not do destructive deletes on entities that carry transaction history. Categories are never
physically deleted; they are soft-deleted via `archivedAt`. The same philosophy extends to accounts (and
possibly transactions later): if it has history attached, archive it, do not DELETE it. Physical deletion
is not the default anywhere.

### 5. Budget rules are immutable. Version, never UPDATE.
When a rule's period, anchor, or goal changes, set `effectiveTo` on the current version and INSERT a new
version row with a new `effectiveFrom`. Never mutate an existing `budgetRule` row's period/anchor. This
keeps past cycle boundaries from shifting retroactively. A rule UPDATE-ed in place is a bug, even if tests pass.

### 6. One function owns all cycle-boundary logic.
`getCycleForDate(rules, date)` is the single source of truth for "which cycle does this date belong to,
and where are its edges." It returns `{ cycleKey, start, end, ruleId }`. No component, query, or helper
computes date boundaries on its own. Convention: **start inclusive, end exclusive.** Document once, never vary.

### 7. Boundary method is a strategy, closed for modification, open for extension.
`boundaryStrategy` drives how edges are computed. Today only `{ type: 'dayOfMonth', day: N }` is
implemented (legacy was monthly-only, anchored "매월 N일"). Future strategies (`biweekly`, `nthWeekday`,
arbitrary payday) get added as new strategy functions plus a branch in `getCycleForDate`. Unimplemented
strategies throw an explicit "not implemented" error. Do not collapse the indirection just because one
case exists now. (Biweekly has NO legacy precedent; its semantics are an open product decision.)

### 8. Goal resolution order is fixed.
For any cycle: start from rule-level defaults (`categoryGoal`), then apply cycle overrides
(`cycleOverride`, `categoryGoalOverride`) where present. Total goal and per-category goals resolve
independently. This resolution lives in one place; screens consume the resolved result, never raw tables.

### 9. Calculation is pure and UI-free.
All budget math lives in a module with zero imports from React, Drizzle, or Next. Plain data in, plain
data out. This is where correctness gets locked with tests. The prior version leaked calculations into
components and that is where the bugs bred. Do not repeat that.

### 10. Store intent, compute derived values. Never store derived values.
Goals-that-track-actuals, totals, remaining, ratios, weekly breakdowns are all derived. Store the user's
**intent** (e.g. a category's goal *type*), never the derived number. See the goals rule below and the
State management section. (Legacy's habit of writing an auto goal back to the DB and re-syncing it was a
primary bug source.)

---

## Categories and goals

Categories have two layers, plus a goal type. Keep all three distinct.

**Layers:**
- **`categoryTemplate` (userId-global):** the editable "기본 카테고리" blueprint. Belongs to no account,
  never has transactions. Source for seeding a new account's categories. Seed the user's template from the
  default list in `_docs/domain-reference.md` on first use.
- **`category` (accountId-scoped):** what an account actually uses; copied from the template at account
  creation (copy semantics, not reference — editing the template never changes existing accounts).
  Transactions attach here. Has `archivedAt`.

**Overwrite is one-way: account → template.** "Overwrite 기본 카테고리 with account X's categories"
replaces the template's contents with a copy of a chosen account's current category list (name/emoji/type).
The template holds no transactions, so this is safe and needs no merge/remap logic. Never template → account destructively.

**Goal type (per category):** a category's goal is one of two kinds.
- **`fixed`:** the user set a specific goal; store that integer amount.
- **`tracksActual`:** the user did NOT set a goal; the category's goal always equals its own actual spend,
  computed as `current + scheduled-remain`. Intent: "don't budget-limit this category, but still let its
  spend count toward the overall picture." **Store the type only; store no amount; compute on read.** This
  is the "store intent, not derived value" rule in action.
- The two **기타 default categories are always `tracksActual`** and cannot be given a fixed goal. Identify
  them by an explicit `isDefault` flag, not by array position.

**Two levels of "remaining," which behave differently (test both):**
- **Category level** (`goal − current`, or the projected `goal − (current + scheduled-remain)`): for a
  `tracksActual` category this is **always 0** by definition and can never go negative on its own.
- **Overall level** (`overall goal − Σ(category goals)`): this is where negatives happen. A `tracksActual`
  category contributes its actual spend into `Σ(category goals)`, so untracked spending can push the
  overall remaining negative even though each such category is individually 0. This is intended (the
  "남은 목표 −235,618원" state).

**Archiving (soft delete):**
- Categories are archived via `archivedAt`, never hard-deleted. **UI says "삭제"; code says archive.** Do
  not create a `deleteCategory` function; only `archiveCategory`. Keep UI wording and code vocabulary separate.
- Archived behavior, defined once and obeyed everywhere: **"hidden in the future, alive in the past."**
  Hidden in new-transaction pickers and goal-setting; still shown on past transactions; still counted in
  past-period aggregates.
- Provide explicit active-only and include-archived data-access functions.
- A "삭제 카테고리 보기" surface lists archived categories and offers **restore**. Permanent deletion is NOT offered by default.

---

## Transactions and planned↔actual linking

A transaction's `status` (`planned` | `actual`) is not a lone flag; completing a plan is a linked pair.

- **status:** `planned` (예정, upcoming) or `actual` (현재, realized). The category fixes the expense/income side.
- **Completing a plan:** the user creates a new `actual` transaction **linked** to the `planned` one.
  The link is **bidirectional** (`linkedTransactionId` on each side).
- **`overAmount`** (nullable, on the actual side) = `actual amount − planned amount` (signed; drives the
  "예정대비 N원 초과" display).
- A linked planned transaction **drops out of scheduled-remain** (no longer outstanding) but **stays in
  the scheduled total.**
- Deleting one side **unlinks the survivor** (clears its `linkedTransactionId` and `overAmount`).
- You **cannot flip a linked transaction's status** directly; unlink first (mirror legacy's conflict guard).
- Fields: accountId, categoryId, amount (integer minor units), date, status, single **title** string
  (NOT an array), tags, memo, nullable `paymentMethodId`, nullable `linkedTransactionId`, nullable `overAmount`.

---

## Payment methods (phase 1: labels only)

Phase 1 treats a payment method as a **simple label** ("what I paid with"), not a balance-moving
asset/card. Model it as a light `accountId`-scoped table (`id`, `accountId`, `name`, `emoji`); transaction
references it via nullable `paymentMethodId`. Do NOT inline the label as a string on the transaction, so
balance tracking can be added later without migrating transaction data. Balance tracking (legacy's
asset/card mechanics) is explicitly deferred; see `_docs/domain-reference.md` §2.

---

## Entry flow and default account

- On entry the user lands on their **default account's budget screen**, not an account picker. The common
  case (one account, or a clear main account) should feel like a single-ledger app.
- The account list is reachable from within that screen (switch, create, set default). Switching swaps the
  entire scope: currency, categories, rules, transactions.
- Creating the first account happens implicitly at onboarding (seeding categories from the template) so
  there is always a default.
- **Account clone** (future): copies an account's structure (categories, budget rule, category goals) into
  a new account. Structure only, NOT transactions. Decide currency handling when built.

---

## State management

The previous version failed partly by putting everything, including derived totals, into one client
store. State splits into three kinds, each with its own home.

### 1. Server data → TanStack Query (and Server Components where possible)
Transactions, budgets, categories, goals are a cache of server data whose source of truth is the DB. They
do NOT go into zustand. Read-only screens (past lookups, statistics) fetch in Server Components and render
server-side. Interactive, frequently-mutated data uses TanStack Query for caching, invalidation, refetch,
and optimistic updates. This structurally prevents the old "added a transaction but the total is wrong" bug.

### 2. Client UI state → zustand
Purely visual state: modal open/close, active tab, in-progress form input, current selection. Zustand's
only job. Keep it small; much of this is fine as `useState`. Do NOT use zustand as a general dumping ground the way redux was.

### 3. Navigation/context state → the URL
What account is viewed, which cycle/month, which expense/income tab, active filters: these live in the URL
(e.g. `/account/travel/budget/2023-09`), not in a store. Survives refresh; back/forward and sharing work for free.

**Never store derived values.** Totals, remaining goal, ring ratio, weekly breakdowns, and tracksActual
goals are computed from source data via the pure budget-math functions, every render. Never held in a
store or synced. This is what makes optimistic updates simple: mutate one source list and every derived figure recomputes.

### Optimistic updates
Default to optimistic updates for **user-initiated mutations whose result the client can fully predict and
whose rollback is clean**: transaction create/update/archive, plan↔actual linking, goal edits, category
create/rename/archive. Do NOT use them for **server-dependent or high-cost mutations**: account creation
(server seeds structure), auth, multi-entity compound operations; show a loading state instead.

Required safeguards whenever optimistic:
- **Rollback by snapshot, never by inverse.** `onMutate` snapshots the cache (`getQueryData`); `onError` restores it.
- **Reconcile regardless of outcome.** `onSettled` invalidates related queries to match server truth.
- **Surface failures.** A silent rollback looks like "it vanished"; show a toast/inline error.
- Because derived values are not stored, both the optimistic apply and the rollback happen in exactly one
  place: the source list cache. Everything downstream recomputes.

---

## SOLID, applied to this codebase

**Single Responsibility.** `getCycleForDate` computes boundaries; it does not read the DB or format
currency. Budget math computes numbers; it does not know about HTTP or currency symbols. A component
renders and handles interaction; it does not compute a cycle or a remaining figure. If a file's
description needs the word "and," find a seam.

**Open/Closed.** The boundary strategy, the currency metadata table, and the category goal type are the
canonical examples. Add a payday scheme by adding a function; add a currency by adding metadata; neither edits existing guts.

**Liskov.** Every `boundaryStrategy` honors the same contract: given a date, return start/end for the
containing cycle, with consistent inclusivity (start inclusive, end exclusive). A strategy that varies the shape or range breaks callers.

**Interface Segregation.** Server Actions and data functions expose narrow, purpose-built signatures. A
screen that needs "the resolved goals for this cycle" gets exactly that, not a grab-bag object.

**Dependency Inversion.** Pure logic depends on nothing concrete. Data access is called at the edges
(Server Actions, loaders), not reached into from inside calculation code. Budget math is testable with hand-built arrays and no DB.

---

## Component reuse and UI conventions

- **Build primitives once.** Buttons, inputs, overlays/modals, tabs, the amount/currency display, the ring
  chart, and the weekly bar chart are shared primitives. A screen composes primitives; it does not
  hand-roll its own button or re-implement currency formatting.
- **Presentational vs container.** Data-fetching/orchestration is separate from pure presentational
  components. Presentational components take props and render; they do not fetch or compute budget figures.
- **No calculation in components.** Components receive already-computed numbers. A component may format,
  never derive. If a component imports the budget-math module to compute, move that up and out.
- **One currency formatter, one date formatter.** Money and dates go through shared, account-currency-aware
  utilities. Never inline `toLocaleString` or ad-hoc date math in a component.
- **Colocate styles, keep components small.** Split anything that grows past a screenful or sprouts many responsibilities.

---

## Data specifics

- **Money:** integer minor units (rule 3). Format only at the display edge.
- **Currency lives on the account only.** Transactions and goals inherit the account's; they carry no currency.
- **Timezone:** cycle boundaries depend on the user's local day. Default **`Asia/Seoul`**, per-user
  override. Decide timezone handling once, centrally; never scatter `new Date()` assumptions.
- **Month-length clamping:** when copying/generating a cycle from a template, a day-N date that exceeds the
  target month clamps to that month's last day (day-31 → Feb 28/29). Required edge case; must be tested.
- **Dates** validate to a strict `YYYY-MM-DD` shape at the edges.
- **Planned vs actual is first-class.** `transaction.status` drives the "예정 금액 / 현재 금액" split.
  Stored, never inferred.

---

## Testing

- Every pure function in the budget-math module and every branch of `getCycleForDate` has vitest tests,
  including: empty cycles; over-budget (negative overall remaining); a `tracksActual` category being 0 at
  category level while contributing to overall `Σ(category goals)`; month-length clamping; cycle-boundary
  transitions across a rule version change; planned/actual linking effects on scheduled vs scheduled-remain.
- When fixing a bug, add the failing test first, then fix.
- Pure logic tests use hand-built fixtures, no DB.

---

## The legacy code is a domain reference, not a structural one

The old `_legacy/client`, `_legacy/client_admin`, and `_legacy/server` directories exist ONLY as a source
of **domain facts**, already distilled into `_docs/domain-reference.md`. Prefer that file; reopen legacy
source only when a specific fact is missing, and take the fact, not the form.

- **Do NOT imitate the old code's architecture, patterns, file layout, data model, or naming.** The
  previous version was buggy and its structure is the reason. "The old code did X" is never a justification for doing X here.
- The old data model was MongoDB (document-oriented). Do not let denormalized document habits leak into the relational schema.
- Do not modify or delete anything in the legacy directories.

---

## Working style in this repo

- New code goes in the new app directory. Work on a feature branch.
- **Data layer and calculation logic land before any UI.** Do not scaffold screens until the schema,
  `getCycleForDate`, and the budget-math functions exist and pass tests.
- When a decision is genuinely ambiguous or seems to require breaking a rule above, stop and ask rather
  than guessing. A wrong guess about cycle, account, goal, or archive semantics is expensive to unwind.
- Prefer clarity over cleverness. This app will be maintained by someone rebuilding their fundamentals; readable beats terse.