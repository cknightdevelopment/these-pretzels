// Runs the question set in evals/questions.json against the real model and
// checks each answer for expected keywords. Costs money: each question is a
// full chat request. Usage: pnpm eval [--only 3] [--filter quote]
import fs from "node:fs/promises";
import path from "node:path";
import { REPO_ROOT, closePool } from "@tp/core";
import { runChat } from "../chat.ts";

interface Case {
  id: string;
  type: string;
  question: string;
  // Every group must match; a group matches if the answer contains any of its strings.
  expect: string[][];
}

const args = process.argv.slice(2);
const only = args.includes("--only") ? Number(args[args.indexOf("--only") + 1]) : Infinity;
const filter = args.includes("--filter") ? args[args.indexOf("--filter") + 1] : undefined;

const cases = (JSON.parse(await fs.readFile(path.join(REPO_ROOT, "evals/questions.json"), "utf8")) as Case[])
  .filter((c) => !filter || c.type === filter || c.id.includes(filter))
  .slice(0, only);

const norm = (s: string) => s.toLowerCase().replace(/['’`]/g, "");
let passed = 0;
let cost = 0;
const failures: { id: string; question: string; missing: string[][]; answer: string }[] = [];

for (const c of cases) {
  let answer = "";
  const started = Date.now();
  for await (const event of runChat([{ role: "user", content: c.question }])) {
    if (event.type === "text") answer += event.delta;
    if (event.type === "done") cost += event.costUsd;
  }
  const missing = c.expect.filter((group) => !group.some((s) => norm(answer).includes(norm(s))));
  const ok = missing.length === 0;
  if (ok) passed++;
  else failures.push({ id: c.id, question: c.question, missing, answer });
  console.log(`${ok ? "PASS" : "FAIL"} ${c.id} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
}

for (const f of failures) {
  console.log(`\n--- ${f.id}: ${f.question}\nmissing: ${JSON.stringify(f.missing)}\n${f.answer.slice(0, 600)}`);
}
console.log(`\n${passed}/${cases.length} passed, estimated cost $${cost.toFixed(3)}`);
await closePool();
