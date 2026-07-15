import 'dotenv/config';
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'postgresql',
  schema: './db/schema/index.ts',
  out: './db/migrations',
  dbCredentials: {
    // Not needed for `drizzle-kit generate`; required for `migrate`/`push`.
    url: process.env.DATABASE_URL ?? '',
  },
});
