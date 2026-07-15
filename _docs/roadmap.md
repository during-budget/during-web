# Development Roadmap

The build order is a **dependency order**, not a wishlist. Lower phases hold up higher ones; do not start
a phase until the one below it is landed and tested. (The previous version of this app collapsed from
building screens before the foundation was solid — this ordering is the guard against a repeat.)

Three principles run through every phase:
1. **Bottom-up.** Pure calculation → data access → auth → the first screen loop → the rest of the screens.
2. **Nail the first loop.** One complete "add transaction → see it → totals/ring update" loop becomes the
   template every other screen copies. Investment here pays back the most.
3. **Extension seeds are already planted.** Accounts, i18n, biweekly/payday cycles, payment-method
   balances, challenges — all have a seat left in the schema or the strategy pattern. Later work opens
   them; it does not redesign.

---

## Phase 1 — Foundation ✅ DONE (`766f11a` → `0e6aeca` → `bc9e1ef`, 48 tests)

The crown jewels: correctness locked with tests, no UI, no auth.

- Drizzle schema (account-scoped, versioned budget rules, override tables, `YYYY-MM-DD` `cycleKey`, DB-level CHECK/FK guards).
- `cycle.ts`: `getCycleForDate` (dayOfMonth), month-length clamp, `splitCycleIntoWeeks` (calendar-aligned, no year-of-week), transition-cycle clamping with `isTransition`.
- `budget-math.ts`: summaries, goal resolution (fixed vs tracksActual), both remaining levels, ring ratios (null vs 0 goal).
- `deleteTransaction` unlink-survivor in one atomic transaction; verified against real migrated Postgres.
- Full vitest matrix incl. Dec→Jan split, partial first week, transition-cycle timeline partition, tracksActual dual-property.

**Done means:** every number is provable in isolation. The rest of the app builds on this and never recomputes it.

---

## Phase 2 — Auth + data-access layer  ◀ NEXT (still no UI)

Nothing real can be handled without a logged-in user and an account context. Two things stand up, in order.

- **NextAuth (google / kakao / naver)** on the `auth_`-prefixed tables. Session → userId.
- **Onboarding / seeding:** first sign-in creates a default account and seeds its categories from the
  user's `categoryTemplate` (itself initialized from the English seed list). There is never a zero-account state.
- **Data-access layer** (Server Actions / Route Handlers) composing the pure functions with the DB:
  account scoping (always filter by accountId), rule-version lookup, override resolution, the
  unlink-survivor delete, transaction/category/goal CRUD. Screens will call only this layer, never the DB directly.

**Done means:** the app is logically complete and exercisable through its API — create an account, add
transactions, read a resolved budget with correct totals — before a single screen exists.

---

## Phase 3 — The core screen loop (app starts to feel like an app)

Do NOT build all screens. Build ONE complete daily loop, end to end, and make it excellent — it's the
template for everything after.

- **Add transaction → see it in the list → totals + ring update.** Includes: the amount/calculator input,
  the transaction list, the ring chart, and optimistic updates (instant reflect, snapshot rollback on failure).
- This is where the settled patterns become concrete: components never calculate; server data via TanStack
  Query; UI state via zustand; account/cycle/tab in the URL. A clean first loop makes the rest near-copy-paste.

**Done means:** the center screen of the app (ring + planned/current/goal) works for real, with a live add loop.

---

## Phase 4 — The remaining screens (variations on the loop)

Faster now; each is a variation on Phase 3's loop, on the already-solid foundation.

- Budget/goal setting (per-category goals, fixed vs tracksActual, overall-over-budget display).
- Daily and weekly views (calendar, weekly bar chart using the bug-free `splitCycleIntoWeeks`).
- Per-category view; transaction detail; the planned→actual completion (linking) flow.
- Category management (add / rename / archive, "view archived" + restore).
- Month navigation and rule-version transitions (surfacing `isTransition` cycles).

**Done means:** a single account is fully usable across all its screens.

---

## Phase 5 — Accounts + i18n (opening the seams already built)

Mostly exposing existing structure through UI, not new design.

- Account switch / create / set-default; account clone (structure only, no transactions); per-account currency.
- Category template editing and the one-way account→template overwrite.
- Add languages if wanted (en exists; the i18n seam is in place).

**Done means:** multiple accounts and (optionally) multiple languages work.

---

## Phase 6 — Polish + deploy

- Error boundaries, loading/empty states, responsive, accessibility.
- Vercel + Neon deploy, env vars, domain. Decide PWA.
- Cosmetic chart skins (no purchasing — out of scope).

**Done means:** shipped.

---

## Deferred (seats left, not scheduled)

Raise before building any of these; each has a placeholder in schema/strategy but no current scope:
biweekly / nthWeekday / payday boundary strategies; payment-method balance tracking (asset/card);
challenges (category/tag spend goals over a range); transaction restore (archive).