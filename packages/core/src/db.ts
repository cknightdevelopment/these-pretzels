import pg from "pg";
import pgvector from "pgvector/pg";
import { env } from "./env.ts";

let pool: pg.Pool | undefined;

export function getPool(): pg.Pool {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: env("DATABASE_URL"),
      max: 10,
      // Keep any single query from hanging a request.
      options: "-c statement_timeout=5000",
    });
  }
  return pool;
}

export async function query<T extends pg.QueryResultRow>(
  text: string,
  params: unknown[] = [],
): Promise<T[]> {
  const result = await getPool().query<T>(text, params);
  return result.rows;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

// Vectors are sent as text and cast with ::vector in SQL; we never read them back,
// so no custom type parser is needed.
export const toVectorSql = (v: number[]): string => pgvector.toSql(v) as string;
