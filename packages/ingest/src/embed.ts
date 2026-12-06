// Fills in missing embeddings for scenes and documents. Safe to re-run.
import { closePool, embedDocuments, query, toVectorSql } from "@sc/core";

const BATCH = 32;

async function embedTable(
  table: "scenes" | "documents",
  textSql: string,
): Promise<void> {
  const [{ n } = { n: 0 }] = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM ${table} WHERE embedding IS NULL`,
  );
  if (n === 0) {
    console.log(`${table}: all embedded`);
    return;
  }
  let done = 0;
  const started = Date.now();
  for (;;) {
    const rows = await query<{ id: number; text: string }>(
      `SELECT id, ${textSql} AS text FROM ${table} WHERE embedding IS NULL ORDER BY id LIMIT ${BATCH}`,
    );
    if (!rows.length) break;
    const vectors = await embedDocuments(rows.map((r) => r.text));
    await query(
      `UPDATE ${table} t SET embedding = v.embedding::vector
       FROM unnest($1::int[], $2::text[]) AS v(id, embedding) WHERE t.id = v.id`,
      [rows.map((r) => r.id), vectors.map(toVectorSql)],
    );
    done += rows.length;
    const rate = done / ((Date.now() - started) / 1000);
    process.stdout.write(`\r${table}: ${done}/${n} (${rate.toFixed(1)}/s)`);
  }
  process.stdout.write("\n");
}

// Give the embedding model a little context: episode title for scenes,
// page and section title for wiki chunks.
await embedTable(
  "scenes",
  `(SELECT e.title FROM episodes e WHERE e.id = scenes.episode_id) || E'\\n' || text`,
);
await embedTable(
  "documents",
  `page_title || CASE WHEN section <> '' THEN ' - ' || section ELSE '' END || E'\\n' || text`,
);
await closePool();
