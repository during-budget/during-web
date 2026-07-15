import { neonConfig, Pool } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-serverless';
import ws from 'ws';
import * as schema from './schema';

// The WebSocket (neon-serverless) driver, NOT neon-http: the data layer needs
// interactive transactions (e.g. the atomic unlink-survivor + delete path),
// which neon-http does not support.
neonConfig.webSocketConstructor = ws;

if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set (use Neon's pooled connection string)");
}

export const db = drizzle(new Pool({ connectionString: process.env.DATABASE_URL }), { schema });
