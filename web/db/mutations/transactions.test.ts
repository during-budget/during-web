/**
 * DB-backed integration tests for the unlink-survivor deletion invariant,
 * running the real migration (checks, FKs, partial indexes) against an
 * in-memory PGlite Postgres. This is deliberately NOT a pure-logic test:
 * the invariant under test lives in the interaction between the data-layer
 * function and the schema's constraints.
 */
import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as schema from '../schema';
import type { Db } from '../types';
import { deleteTransaction } from './transactions';

const client = new PGlite();
const db = drizzle(client, { schema }) as unknown as Db;

const USER_ID = 'user-1';
let accountId: string;
let categoryId: string;

beforeAll(async () => {
  const migration = readFileSync(
    path.join(__dirname, '../migrations/0000_init.sql'),
    'utf8',
  );
  for (const statement of migration.split('--> statement-breakpoint')) {
    await client.exec(statement);
  }

  await db.insert(schema.authUsers).values({ id: USER_ID, email: 'test@example.com' });
  const [account] = await db
    .insert(schema.accounts)
    .values({ userId: USER_ID, name: 'Daily', currency: 'KRW', isDefault: true })
    .returning();
  accountId = account.id;
  const [category] = await db
    .insert(schema.categories)
    .values({ accountId, name: 'Food', emoji: '🍚', type: 'expense', sortOrder: 0 })
    .returning();
  categoryId = category.id;
});

beforeEach(async () => {
  await db.delete(schema.transactions);
});

/** Insert a linked planned/actual pair: planned 50_000 → actual 60_000, overAmount +10_000. */
async function insertLinkedPair() {
  const [planned] = await db
    .insert(schema.transactions)
    .values({
      accountId,
      categoryId,
      status: 'planned',
      amount: 50_000,
      date: '2026-07-10',
      title: 'Groceries (planned)',
    })
    .returning();
  const [actual] = await db
    .insert(schema.transactions)
    .values({
      accountId,
      categoryId,
      status: 'actual',
      amount: 60_000,
      date: '2026-07-12',
      title: 'Groceries',
      linkedTransactionId: planned.id,
      overAmount: 10_000, // 60_000 actual − 50_000 planned
    })
    .returning();
  await db
    .update(schema.transactions)
    .set({ linkedTransactionId: actual.id })
    .where(eq(schema.transactions.id, planned.id));
  return { plannedId: planned.id, actualId: actual.id };
}

const fetchTxn = async (id: string) =>
  (await db.select().from(schema.transactions).where(eq(schema.transactions.id, id)))[0];

describe('deleteTransaction — unlink-survivor integrity', () => {
  it('deleting the planned side clears BOTH link fields on the actual survivor, intact otherwise', async () => {
    const { plannedId, actualId } = await insertLinkedPair();

    // The dangerous direction: the survivor carries an overAmount, so a naive
    // FK-only unlink would trip the CHECK. Must complete without error.
    await deleteTransaction(db, plannedId);

    expect(await fetchTxn(plannedId)).toBeUndefined();
    const survivor = await fetchTxn(actualId);
    expect(survivor.linkedTransactionId).toBeNull();
    expect(survivor.overAmount).toBeNull();
    // Otherwise untouched.
    expect(survivor).toMatchObject({
      status: 'actual',
      amount: 60_000,
      date: '2026-07-12',
      title: 'Groceries',
      categoryId,
    });
  });

  it('deleting the actual side unlinks the planned survivor', async () => {
    const { plannedId, actualId } = await insertLinkedPair();

    await deleteTransaction(db, actualId);

    expect(await fetchTxn(actualId)).toBeUndefined();
    const survivor = await fetchTxn(plannedId);
    expect(survivor.linkedTransactionId).toBeNull();
    expect(survivor.overAmount).toBeNull();
    expect(survivor).toMatchObject({ status: 'planned', amount: 50_000 });
  });

  it('deletes an unlinked transaction without side effects', async () => {
    const [lone] = await db
      .insert(schema.transactions)
      .values({
        accountId,
        categoryId,
        status: 'actual',
        amount: 5_000,
        date: '2026-07-01',
        title: 'Coffee',
      })
      .returning();

    await deleteTransaction(db, lone.id);
    expect(await fetchTxn(lone.id)).toBeUndefined();
  });

  it('throws on an unknown id and leaves existing rows untouched', async () => {
    const { plannedId, actualId } = await insertLinkedPair();

    await expect(
      deleteTransaction(db, '00000000-0000-0000-0000-000000000000'),
    ).rejects.toThrow(/not found/);

    // The whole operation is one transaction: the speculative unlink rolled back.
    const planned = await fetchTxn(plannedId);
    const actual = await fetchTxn(actualId);
    expect(planned.linkedTransactionId).toBe(actualId);
    expect(actual.linkedTransactionId).toBe(plannedId);
    expect(actual.overAmount).toBe(10_000);
  });
});

describe('schema last-resort guards (direct DB access bypassing the data layer)', () => {
  it('raw delete of the planned side is REJECTED while the survivor holds an overAmount (fail closed)', async () => {
    const { plannedId, actualId } = await insertLinkedPair();

    // ON DELETE SET NULL would null the survivor's link while overAmount is
    // still set — the CHECK refuses, so no half-updated state can exist.
    // (Drizzle wraps the Postgres error; the constraint name is on `cause`.)
    const error = await db
      .execute(sql`DELETE FROM "transaction" WHERE "id" = ${plannedId}`)
      .then(() => null, (e: unknown) => e as Error);
    expect(error).not.toBeNull();
    expect(String(error!.cause ?? error)).toMatch(/transaction_over_amount_requires_link/);

    // Pair fully intact after the rejected delete.
    expect((await fetchTxn(plannedId)).linkedTransactionId).toBe(actualId);
    expect((await fetchTxn(actualId)).overAmount).toBe(10_000);
  });

  it('raw delete of the actual side unlinks the planned survivor cleanly via ON DELETE SET NULL', async () => {
    const { plannedId, actualId } = await insertLinkedPair();

    await db.execute(sql`DELETE FROM "transaction" WHERE "id" = ${actualId}`);

    const survivor = await fetchTxn(plannedId);
    expect(survivor.linkedTransactionId).toBeNull();
    expect(survivor.overAmount).toBeNull();
  });

  it('CHECK rejects an overAmount without a link on insert', async () => {
    const error = await db
      .insert(schema.transactions)
      .values({
        accountId,
        categoryId,
        status: 'actual',
        amount: 1_000,
        date: '2026-07-01',
        title: 'bad row',
        overAmount: 500,
      })
      .then(() => null, (e: unknown) => e as Error);
    expect(error).not.toBeNull();
    expect(String(error!.cause ?? error)).toMatch(/transaction_over_amount_requires_link/);
  });
});
