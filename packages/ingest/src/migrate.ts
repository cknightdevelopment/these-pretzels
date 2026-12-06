import fs from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT, closePool, getPool } from "@tp/core";

const sql = await fs.readFile(path.join(REPO_ROOT, "db/schema.sql"), "utf8");
await getPool().query(sql);
console.log("Schema applied.");
await closePool();
