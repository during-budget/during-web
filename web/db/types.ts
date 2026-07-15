import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './schema';

/**
 * Driver-agnostic database handle for data-layer functions (Dependency
 * Inversion: mutations receive a handle instead of importing the singleton).
 * Satisfied by the neon-serverless client in the app and by a PGlite client
 * in tests. Must support interactive transactions.
 */
export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;
