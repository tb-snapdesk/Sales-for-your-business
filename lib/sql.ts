import { neon } from "@neondatabase/serverless";
import { Pool } from "pg";
import { attachDatabasePool } from "@vercel/functions";

/**
 * Connexion à la base, quel que soit l'hébergeur :
 *  - SUPABASE_DATABASE_URL (ou toute adresse Postgres hors Neon) : pilote Postgres standard (pg) ;
 *  - sinon DATABASE_URL Neon : pilote HTTP de Neon.
 * SUPABASE_DATABASE_URL passe avant DATABASE_URL : on peut basculer sans toucher à l'adresse Neon,
 * qui reste disponible pour rapatrier l'historique.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = any;
export interface Sql {
  query(text: string, params?: unknown[]): Promise<Row[]>;
  /** Plusieurs requêtes d'un bloc : tout ou rien. */
  transaction(queries: [string, unknown[]?][]): Promise<void>;
}

export const databaseUrl = (): string => (process.env.SUPABASE_DATABASE_URL || process.env.DATABASE_URL || "").trim();

function pgSql(url: string): Sql {
  const pool = new Pool({ connectionString: url, max: 3, ssl: /sslmode=disable|localhost|127\.0\.0\.1/.test(url) ? undefined : { rejectUnauthorized: false } });
  attachDatabasePool(pool);
  return {
    query: async (text, params) => (await pool.query(text, params as unknown[])).rows,
    transaction: async (queries) => {
      const c = await pool.connect();
      try {
        await c.query("begin");
        for (const [t, p] of queries) await c.query(t, p as unknown[]);
        await c.query("commit");
      } catch (e) {
        await c.query("rollback").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    },
  };
}

function neonSql(url: string): Sql {
  const sql = neon(url);
  return {
    query: (text, params) => sql.query(text, params as unknown[]) as Promise<Row[]>,
    transaction: async (queries) => { await sql.transaction(queries.map(([t, p]) => sql.query(t, p as unknown[]))); },
  };
}

const g = globalThis as unknown as { __radarSql?: Map<string, Sql> };
/** Une seule connexion par adresse, réutilisée d'une requête à l'autre. */
export function connect(url = databaseUrl()): Sql | null {
  if (!url) return null;
  g.__radarSql ??= new Map();
  let s = g.__radarSql.get(url);
  if (!s) {
    s = /\.neon\.tech/i.test(url) ? neonSql(url) : pgSql(url);
    g.__radarSql.set(url, s);
  }
  return s;
}
