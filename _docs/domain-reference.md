# Domain Reference

Distilled **domain facts** extracted from the legacy `_legacy/client`, `_legacy/client_admin`, and
`_legacy/server` directories. This exists so we never have to reopen the old (buggy) code again.

**How to read this file:**

- These are **facts and business rules**, not architecture. The old code's structure, data model
  (MongoDB documents), file layout, and naming are deliberately **not** carried over. See `CLAUDE.md`.
- Where a legacy fact conflicts with a decision already made in `CLAUDE.md`, the fact is recorded
  **and** the divergence is flagged. `CLAUDE.md` wins; this file only tells you what the app has to honor.
- Anything genuinely missing or ambiguous is under **Open questions** at the end, not guessed.
- **Resolved** decisions (settled with the product owner after extraction) are marked inline with
  `[RESOLVED]` so nobody reopens them.

---

## 0. Naming trap — read this first

The legacy code and the new app use the word **"planned" to mean opposite things.** This is the single
most dangerous source of confusion when porting. Map every legacy term through this table:

| Concept (what it actually is)                    | Legacy term / field                          | Korean UI label | New-app term (`CLAUDE.md`)          |
| ------------------------------------------------ | -------------------------------------------- | --------------- | ----------------------------------- |
| A realized/actual transaction                    | `isCurrent: true`, "current", `amountCurrent`| 현재내역        | transaction `status: actual`        |
| An upcoming/predicted transaction                | `isCurrent: false`, "scheduled", `amountScheduled` | 예정내역  | transaction `status: planned`       |
| The **target/goal** amount for a cycle/category  | `amountPlanned`, `expensePlanned` ("planned")| 목표            | **goal** (`categoryGoal`, cycle goal) |
| One month's budget instance                      | "budget" (`year`, `month`, `startDate`, `endDate`) | —         | **cycle**                           |
| The reusable template a month is copied from     | "basic budget" (`기본 예산`, `basicBudgetId`)| —               | **budget rule** / template          |
| The user's editable default category set         | user-level `categories` array                | 기본 카테고리   | `categoryTemplate` (userId-global)  |
| The spending category actually used in a cycle   | budget-level `categories` subdocument        | 카테고리        | `category` (accountId-scoped)       |

> **In legacy, "planned" = goal/target, NOT "planned transaction."** In the new app, "planned" = an
> upcoming transaction (legacy's "scheduled"). Never let legacy's `amountPlanned` naming leak in as
> "planned amount"; it is a **goal**.

Also note: the legacy app had **no "account" concept at all.** Everything (categories, budgets,
transactions, payment methods) hung directly off the user. The new app's `account` container is a new
structural decision with no legacy precedent — do not look for account facts here.

---

## 1. Default category list (seed source for a new account's categories)

These are the categories seeded for a brand-new user. In the new app this is the `categoryTemplate`
blueprint, copied into an account's `category` set on account creation.

Each category has a **name**, an **emoji**, and a **type** (expense or income). **New-app seed names are
English** (the app is English-first with i18n; see `CLAUDE.md`). The original Korean names are kept in
parentheses as the legacy origin, not as stored values.

### Expense categories

| Order | Seed name (en) | (Legacy KR) | Emoji | Type    |
| ----- | -------------- | ----------- | ----- | ------- |
| 1     | Food           | 식비        | 🍚    | expense |
| 2     | Transport      | 교통비      | 🚉    | expense |
| 3     | Living         | 생활        | 🛒    | expense |
| 4     | Shopping       | 쇼핑        | 🛍️    | expense |
| 5     | Culture/Leisure| 문화/여가   | 🎬    | expense |
| 6     | Housing/Utilities | 주거/통신| 🏠    | expense |
| 7     | Medical/Health | 의료/건강   | 🏥    | expense |
| 8     | Events         | 경조사      | 💌    | expense |

### Income categories

| Order | Seed name (en) | (Legacy KR) | Emoji | Type   |
| ----- | -------------- | ----------- | ----- | ------ |
| 1     | Salary         | 월급        | 💰    | income |
| 2     | Allowance      | 용돈        | 💵    | income |
| 3     | Interest       | 이자        | 🏦    | income |
| 4     | Benefits       | 혜택        | 👍    | income |
| 5     | Secondhand     | 중고        | ♻️    | income |

> **Emoji change from legacy:** 중고/Secondhand used 🥕 in legacy (a reference to the Korean app 당근마켓),
> which carries no meaning in English. Changed to ♻️ for the English-first app.

### The two "Etc" (fallback) categories — special

The seed list ends with exactly two special **default fallback categories**, always present, one per side:

| Seed name (en) | (Legacy KR) | Emoji | Type    | Role                                 |
| -------------- | ----------- | ----- | ------- | ------------------------------------ |
| Etc            | 기타        | 💸    | expense | Default expense bucket (`isDefault`) |
| Etc            | 기타        | 💵    | income  | Default income bucket (`isDefault`)  |

Rules the legacy code enforces about these two "Etc" (기타) categories:

- They are **always the last two entries**, in order: default-expense second-to-last, default-income last.
  Lookups literally rely on position (`length - 2`, `length - 1`). *(New app should identify them by an
  explicit `isDefault` flag, not by array position.)*
- They **cannot be deleted or renamed away**; every category-editing path re-appends them at the end.
- Their goal is **always auto (tracksActual)** — never a manually fixed goal. See §3b. `[RESOLVED]`
- They are the **fallback destination**: in legacy, deleting a normal category re-pointed that category's
  transactions to the same-side Etc. (New app diverges — it **archives** instead of deleting; see §3f and `CLAUDE.md`.)

> **Latent legacy bug, for awareness:** the seed array had a stray extra comma creating a sparse hole
> between the income and default groups. The **intent** is unambiguous — expense list, then income list,
> then the two 기타 defaults — so seed in that order and ignore the hole.

**No other entities are seeded on signup.** Assets, cards, and payment methods all start **empty**; the
user adds their own. Only categories are seeded.

---

## 2. Payment methods `[RESOLVED — labels only in phase 1]`

**Resolution:** In the new app, phase 1 treats a payment method as a **simple label** ("what did I pay
with"), NOT a balance-moving asset/card. The whole balance-tracking mechanism below is **deferred to a
later phase**. Model payment methods as a light, `accountId`-scoped table (`id`, `accountId`, `name`,
`emoji`) with `transaction.paymentMethodId` nullable. Do NOT inline the label as a string on the
transaction; the reference leaves room to add balance tracking later without migrating transaction data.
`updateAsset` (Open question 6) is therefore moot in phase 1.

The legacy behavior below is recorded only for when/if balance tracking is built later.

<details>
<summary>Legacy balance-tracking behavior (deferred, not for phase 1)</summary>

A "payment method" in the legacy domain was a real-world money source attached to a transaction so that
recording an actual expense/income also moved a tracked balance. Two kinds:

- **Asset (자산)** — holds a running balance. Fields: emoji, title, amount (balance), detail. Sub-kinds:
  `account` (계좌), `cash` (현금), `etc` (기타).
- **Card (카드)** — no own balance; draws from a linked asset. Fields: emoji, title, detail,
  `paymentDate` (day-of-month the bill settles), `linkedAssetId`. Sub-kinds: `debit` (체크카드),
  `credit` (신용카드), `prepaid` (선불카드).

Balance rules: only a **realized** transaction with `updateAsset` on moves a balance; upcoming never
does. Expense subtracts, income adds; a card applies to its linked asset. Editing a realized
transaction's amount / method / planned↔actual / `updateAsset` **reverses the old effect and re-applies
the new** ("cancel" then "exec"). Payment methods were never deletable (visibility toggle only).
</details>

> ⚠️ **Scope note:** "Payment method" is a **different concept** from the app-store "payment" of buying a
> chart skin (§5/§6) and from the PortOne/IAP checkout in legacy. Do not conflate them.

---

## 3. Business rules (budget / transaction / cycle logic worth preserving)

This is the crown-jewels section — the correctness logic. Expressed as rules, not code.

### 3a. The three amount layers, per cycle and per category

For any cycle (legacy: one month's budget) the app tracks, **on each side (expense and income
independently)** and also **per category**, these amounts:

- **Current (현재 / actual):** sum of amounts of all realized transactions.
- **Scheduled (예정 / upcoming):** sum of amounts of all upcoming transactions.
- **Scheduled-remain:** sum of upcoming transactions that have **not yet been realized** (not linked to
  an actual — see §3c). This is "planned spend still outstanding."
- **Goal (legacy `planned` / 목표):** the target amount. Set at two levels: an **overall** goal per side
  (legacy `expensePlanned` / `incomePlanned`) and a **per-category** goal. See §3b for goal types.
- **Goal-remain (legacy `plannedRemain`):** overall goal minus the sum of per-category goals on that side —
  i.e., goal budget **not yet allocated** to categories. Can go negative (over-allocated). This is the
  only place category-level goals produce a negative; see §3d.

> Sums are **always same-currency, same-account** (legacy: same user, single implicit ledger). Never a
> cross-currency or cross-account total. (`CLAUDE.md` rule 2.)

### 3b. Per-category goal: fixed vs tracks-actual `[RESOLVED]`

Each category's goal is one of two **types** (legacy called this `autoPlanned`):

- **`tracksActual` (legacy `autoPlanned: true`, the default):** the category has **no manually set goal**;
  its goal always equals its own actual spend, computed as **`current + scheduled-remain`**. The user's
  intent: "I don't want to budget-limit this category, but I still want its spend to count toward the
  overall picture." Because goal always equals actual, this category's **own** goal-vs-actual is always
  **exactly 0** (never negative — see §3d).
- **`fixed` (legacy `autoPlanned: false`):** the user typed a specific goal; store that number. Setting a
  goal manually flips the category from `tracksActual` to `fixed`.
- The two **기타 default categories are always `tracksActual`**, and cannot be given a fixed goal.

> **New-app implementation (`CLAUDE.md`):** store the **goal *type* (intent)**, not a derived amount. For
> `tracksActual`, store NO amount; compute `current + scheduled-remain` on read. This preserves the
> feature while obeying the "never store derived values" rule (the legacy approach of writing the auto
> goal back to the DB and re-syncing it on every transaction was a bug source).

### 3c. Completing a plan: linking a planned transaction to its actual

This is how "예정 → 현재" (mark a plan as done) works, and it must be preserved:

- To **complete** an upcoming (planned) transaction, the user creates a **new realized (actual)
  transaction linked to it.** The two are linked **bidirectionally** (each references the other).
- On linking, an **`overAmount`** is stored on the realized side = **actual amount − planned amount**
  (positive = came in over the plan, negative = under). This drives the "예정대비 N원 초과" display.
- Once a planned transaction is linked/realized, it **stops counting toward scheduled-remain** (no longer
  outstanding) but **still counts in the scheduled total.**
- Deleting one side of a linked pair **unlinks the survivor** (clears its link and its `overAmount`).
- You **cannot flip a linked transaction's planned↔actual state** directly (legacy throws a conflict
  error). Unlink first.

> **New app:** `status` is not a lone flag. A transaction needs `linkedTransactionId` (nullable,
> bidirectional) and `overAmount` (nullable, on the actual side). Scheduled-remain excludes linked
> planned transactions; scheduled total includes them.

### 3d. Over-budget / remaining computations (two distinct levels — do not conflate)

There are **two different "remaining" calculations** and they behave differently:

- **Category level (this category vs its own goal):** `goal − current` (and the projected variant
  `goal − (current + scheduled-remain)`). For a `tracksActual` category this is **always 0** by
  definition (goal equals actual); it can **never** go negative on its own.
- **Overall level (whole side vs its category goals):** `overall goal − Σ(category goals)`. This is
  `goal-remain` from §3a and **is where negatives happen.** A `tracksActual` category contributes its
  actual spend (`current + scheduled-remain`) into `Σ(category goals)`, so heavy spend in untracked
  categories can push the overall remaining **negative** even though each such category is individually 0.
  This is intended (the screenshot's "남은 목표 −235,618원").
- **"Over" states** the UI distinguishes at the appropriate level:
  - current over goal ⇔ `goal − current < 0`
  - scheduled over goal ⇔ there is scheduled spend **and** `goal − scheduled − current < 0`
- Over-budget is a normal, first-class state (negative overall remaining is allowed and displayed, not clamped).

> **Test both levels explicitly:** a `tracksActual` category's own goal-vs-actual is 0, AND its actual
> spend still contributes to overall `Σ(category goals)` and can drive overall remaining negative.

### 3e. Cycle / period handling (legacy)

- Legacy budgets were **monthly only**, identified by `(user, year, month)`, each with an explicit
  `startDate`/`endDate`. **There is no biweekly, weekly, or arbitrary-payday cycle anywhere in legacy.**
  (The "weekly" view that exists is just a *display* — daily amounts grouped into weeks **within** a
  month — not a cycle boundary.)
- The client labeled the cycle anchor as **"매월 N일"** ("every month, day N") — a **day-of-month anchor**.
  Maps directly to `boundaryStrategy { type: 'dayOfMonth', day: N }`.
- A **template ("basic budget" / 기본 예산)** held the reusable structure. Creating a concrete month's
  budget **copied the template's categories and its transactions**, re-dating each transaction into the
  target month and **clamping the day to that month's last day** (e.g. a day-31 item lands on Feb 28/29).
  **This month-length clamping is a required edge case for the new cycle/copy math — must be tested.**
- All date math was **timezone-aware**, using the user's timezone setting or defaulting to **`Asia/Seoul`**.
  Cycle boundaries depend on the user's local day. (`CLAUDE.md`: decide timezone handling once, centrally.)

#### Weekly split (for the weekly bar chart) `[CONFIRMED from legacy util/date.ts]`

- **Calendar-aligned weeks, week starts on Sunday.** Legacy used dayjs `startOf('week')` with default
  locale (Sunday). Matches the Sun–Sat day grid in the screenshots. (New app: make week-start-day a
  setting, default Sunday.)
- Week index for a date = whole-week difference between that date and the **cycle start floored to its
  Sunday** (`dayjs(date).diff(dayjs(cycleStart).startOf('week'), 'week')`). So a cycle starting mid-week
  yields a **partial first week** (and possibly a partial last week), which is the intended behavior.
- Empty days inside a partial week render as zero (the daily-amount object only holds in-range dates).
- Labels: 첫째주 / 둘째주 / 셋째주 / 넷째주 / 다섯째주 (max five slices for a month).

> **⚠️ Two legacy bugs here — do NOT reproduce them.** The new `splitCycleIntoWeeks` must avoid both:
> 1. **Year-boundary break.** Legacy computed week *count* as `dayjs(end).week() - dayjs(start).week() + 1`
>    using the **year-of-week number** (1–53), which resets each year. A cycle spanning Dec→Jan gives e.g.
>    `1 - 52 + 1 = -51` — a negative/garbage week count. (Legacy's own TODO comments hint at this unease.)
> 2. **Two inconsistent week countings.** The week *count* (`getWeekNumbers`, based on `.week()`) and the
>    date→week *mapping* (`getWeekIdx`, based on `diff('week')`) were computed by **different methods** that
>    can disagree at boundaries, so a date can map to a week index the label array doesn't have (lost/misplaced bars).
>
> **New-app rule:** a single function derives BOTH the week slices and the date→week mapping from one
> source. `splitCycleIntoWeeks(cycleStart, cycleEnd, weekStartsOn)` returns an array of
> `{ weekIndex, start, end }` (each slice clamped to the cycle's `[start, end)`), built by pure date
> arithmetic — **never using year-of-week numbers.** Count is the array length; mapping is a lookup in the
> same array. This makes year/month spans irrelevant and keeps count and mapping impossible to desync.

### 3f. Category deletion → reassignment (legacy behavior; new app diverges)

- **Legacy:** deleting a normal category **moved its transactions to the same-side 기타 (default)
  category**, then removed the category.
- **New app (`CLAUDE.md` rule 4):** does **not** hard-delete. Categories are **archived** (`archivedAt`);
  past transactions keep their original category; archived spending still counts in past aggregates. The
  legacy "reassign to 기타" remap is therefore **not needed** — recorded only so nobody reintroduces it.

### 3g. Validation rules the old code visibly guards

- Creating a transaction requires: cycle id, date, planned-or-actual flag, title, amount, category id.
- Dates are validated against a strict **`YYYY-MM-DD`** shape on the API edges.
- Amounts are treated as **integers** (KRW whole numbers). No floats. (New app: integer minor units —
  `CLAUDE.md` rule 3.)
- The two 기타 defaults are protected on every category edit (can't be dropped or duplicated).
- Auth guards: at least one login identity required; "email already in use" and "SNS already linked to
  another account" are explicit errors.

---

## 4. Domain vocabulary

Use these concepts consistently (and see §0 for the legacy↔new mapping):

- **Account** *(new; no legacy equivalent)* — the container that owns a currency, its categories, its
  budget rule, and its transactions. Everything scopes to an account.
- **Category** — a spending/earning bucket with a name, emoji, and a **type: expense or income**, plus a
  **goal type: fixed or tracksActual** (§3b). Two layers: userId-global **template** vs account-scoped
  **instance**.
- **Etc (기타) / default category** — the always-present fallback bucket, one per side; always tracksActual.
- **Cycle** *(legacy: "budget" / a month)* — one recurring budgeting period with a start (inclusive) and
  end (exclusive), an overall goal, and per-category goals. **Keyed by its start date (`YYYY-MM-DD`),
  period-agnostic** (not `YYYY-MM`, which would break biweekly); see `CLAUDE.md` rule 6.
- **Budget rule / template** *(legacy: "basic budget" / 기본 예산)* — the reusable definition a cycle is
  generated from.
- **Goal / 목표** *(legacy: "planned" / `amountPlanned`)* — the **target** amount, overall and per category.
- **Transaction** — a single money movement. Has a **status: planned (예정) or actual (현재)**, a category
  (which fixes its expense/income side), amount, date, single **title** label, **tags**, **memo**, an
  optional **payment method** reference, and (when completed) a **`linkedTransactionId`** + **`overAmount`**.
- **Planned vs actual (예정 vs 현재)** — the first-class status split. A planned transaction is completed
  by **linking** it to an actual one (§3c).
- **`overAmount`** — on a completed pair, the signed difference `actual − planned`.
- **Payment method** *(phase 1: label only)* — a light `accountId`-scoped label for "what I paid with."
- **Tag** — free-form label on a transaction; transactions are searchable by tag.
- **Memo** — free-text note on a transaction.

---

## 5. Settings & display facts (currency, timezone, themes, chart skins)

- **Currency:** legacy was **KRW-only**, formatted with a **`원` suffix**. No multi-currency, no conversion.
  → New app: currency lives on the **account**, integer minor units, one currency-aware formatter at the
  edge (`CLAUDE.md` rule 3).
- **Timezone:** default **`Asia/Seoul`**; per-user override; all cycle date math is timezone-aware.
- **Themes:** default **`basic`**. Full set: `basic`, `mint`, `sky`, `blue`, `purple`, `pink`, `green`,
  `yellow`, `red`, `brown`.
- **Chart skins (cosmetic ring-chart character):** `basic` (민둥 듀링, free default), `cat` (고양이),
  `bunny` (토끼), `bear` (곰돌이). Each skin has skin-specific ring "hide degrees" (cosmetic overlay
  tuning), not domain math. In legacy, non-`basic` skins were **paid** — purchasing is out of scope (§6).
- **Ring chart & weekly bar chart** are the two signature visualizations (ring: goal vs current/scheduled;
  weekly bar: daily income/expense grouped by week within a cycle).

---

## 6. Legacy features deliberately out of scope (do NOT reintroduce)

- **In-app purchases / chart-skin store / PortOne / iOS·Android billing** — no in-app purchase. Skins may
  remain as a cosmetic concept, but **purchasing is out of scope.**
- **Challenges** — legacy compared spend on a **category or tag** (`<`, `≤`, `>`, `≥`) against an amount
  over a date range. Not in current scope; raise before building (Open question 5).
- **Guest users** and legacy SNS server-auth plumbing — new app uses **NextAuth (google / kakao / naver)**.
- **Backup, agreement/consent, and migration** models — not part of the new domain.
- **Payment-method balance tracking (asset/card)** — deferred to a later phase (§2).
- The whole legacy **MongoDB document data model** — new app is relational (Neon Postgres + Drizzle); do
  not let denormalized document habits leak in. (`CLAUDE.md`.)

---

## 7. Open questions (decide with the user)

1. **Biweekly cycle semantics.** Legacy is monthly-only; **no** biweekly/payday logic to copy. Anchor
   date, how the first period is chosen, behavior across month ends — all need a product decision. *(Still open.)*
2. **Accounts.** No legacy precedent. Per-account currency, default-account rule, onboarding, set-default,
   and **account clone** (structure-only) are all new. *(Still open — direction set in `CLAUDE.md`, exact UX TBD.)*
3. **Category template overwrite UX.** One-way (account → template) is decided in `CLAUDE.md`; confirm the
   exact interaction. *(Still open.)*
4. **Which income categories survive.** `혜택` (👍) and `중고` (🥕) are niche — keep in the seed or trim? *(Still open.)*
5. **Challenges.** Keep the category/tag spending-goal-over-a-range feature at all? *(Still open.)*
6. **`updateAsset` default.** `[RESOLVED]` Moot in phase 1 — payment methods are labels only, no balance movement (§2).
7. **Transaction title shape.** `[RESOLVED]` Legacy modeled `title` as an array of strings (unusual).
   New app uses a **single string label**. Do not carry over the array.