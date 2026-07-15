import { eq } from 'drizzle-orm';
import { transactions } from '../schema';
import type { Db } from '../types';

/**
 * Hard-delete a transaction (transactions are leaf entities — CLAUDE.md rule 4
 * exception), owning the FULL unlink-survivor operation in one atomic DB
 * transaction:
 *
 *   1. Clear the survivor's `linkedTransactionId` AND `overAmount` in a single
 *      UPDATE (the survivor is the row whose linkedTransactionId points at the
 *      target — links are bidirectional). Clearing both in one statement means
 *      the CHECK `over_amount IS NULL OR linked_transaction_id IS NOT NULL`
 *      is never transiently violated.
 *   2. Delete the target. Because the survivor no longer references it, the
 *      FK's ON DELETE SET NULL has nothing to do — it never fires against a
 *      row that still carries an overAmount.
 *
 * The schema-level ON DELETE SET NULL remains only as a last-resort guard for
 * direct DB deletes that bypass this function. Its behavior there is fail-safe
 * either way: deleting the actual side unlinks the planned survivor cleanly
 * (a planned row never has overAmount); deleting the planned side while the
 * actual survivor has an overAmount is REJECTED by the CHECK — the DB refuses
 * to produce a half-updated state.
 */
export async function deleteTransaction(db: Db, id: string): Promise<void> {
  await db.transaction(async (tx) => {
    // Unlink the survivor first — both fields in ONE statement (no-op if unlinked).
    await tx
      .update(transactions)
      .set({ linkedTransactionId: null, overAmount: null })
      .where(eq(transactions.linkedTransactionId, id));

    const deleted = await tx
      .delete(transactions)
      .where(eq(transactions.id, id))
      .returning({ id: transactions.id });

    if (deleted.length === 0) {
      throw new Error(`deleteTransaction: transaction ${id} not found`);
    }
  });
}
