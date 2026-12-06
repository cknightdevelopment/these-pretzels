// Grades story answers for accuracy, not just keywords. Each answer is checked
// by an Opus judge against the full transcript and wiki summary of the
// episodes involved. Costs money (roughly $0.10–0.15 per answer with judging).
// Usage: CLAUDE_MODEL=claude-sonnet-5-5 pnpm eval:story [--runs 2] [--filter rye]
// Writes evals/results/story-<model>.json.
import fs from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import { REPO_ROOT, closePool, query } from "@sc/core";
import { runChat } from "../chat.ts";
import { config, estimateCost } from "../config.ts";

const JUDGE_MODEL = "claude-opus-5-5";

interface Case {
  id: string;
  question: string;
  episodes: string[];
}

const args = process.argv.slice(2);
const runs = args.includes("--runs") ? Number(args[args.indexOf("--runs") + 1]) : 2;
const filter = args.includes("--filter") ? args[args.indexOf("--filter") + 1] : undefined;
const cases = (JSON.parse(await fs.readFile(path.join(REPO_ROOT, "evals/story.json"), "utf8")) as Case[]).filter(
  (c) => !filter || c.id.includes(filter),
);

const Verdict = z.object({
  claims: z.array(
    z.object({
      claim: z.string().describe("One factual claim from the answer, in a few words"),
      verdict: z.enum(["supported", "contradicted", "not_in_sources"]),
      likely_true: z
        .enum(["yes", "no", "unsure"])
        .describe("Your own knowledge of the show, for not_in_sources claims; 'yes' for supported ones"),
      note: z.string().describe("Why, briefly; empty when supported"),
    }),
  ),
  answers_question: z.boolean().describe("Does it directly answer what was asked?"),
  followups: z.array(
    z.object({
      question: z.string(),
      premise: z.enum(["true", "false", "unsure"]).describe("Is every assumption in the question true for the show?"),
    }),
  ),
  voice: z.number().int().min(1).max(5).describe("Fit to the target voice; 5 = exactly right"),
  voice_note: z.string(),
});
type Verdict = z.infer<typeof Verdict>;

const JUDGE_SYSTEM = `You check answers from a Seinfeld Q&A bot for accuracy.

You get the question, the bot's answer, its suggested follow-up questions, and source material: the full fan transcript and the wiki plot summary of the relevant episodes. Transcripts lack apostrophes and may have small transcription errors.

Split the answer into its factual claims (who did what, why, which episode, quotes, outcomes). Skip pure jokes and opinions unless they state or imply a fact. For each claim:
- supported: the sources clearly back it.
- contradicted: the sources say otherwise (wrong person, wrong reason, wrong order, wrong outcome, misattributed quote).
- not_in_sources: the sources don't settle it, for example a claim about another episode. Then also give your own judgment in likely_true.
Be strict about who did what and why. Be lenient about paraphrase and approximate wording.

For each follow-up question, judge whether its premise is true of the show.

Target voice: a friend who has seen every episode a dozen times. Quick, warm and a little dry; answer straight first, then at most one bit of wit; no character roleplay; under 90 words except for quotes. Score 1–5.`;

const anthropic = new Anthropic();

async function sources(seids: string[]): Promise<string> {
  const parts: string[] = [];
  for (const seid of seids) {
    const [ep] = await query<{ id: number; title: string; summary: string | null }>(
      "select id, title, summary from episodes where seid = $1",
      [seid],
    );
    if (!ep) throw new Error(`No episode ${seid}`);
    const lines = await query<{ speaker_raw: string; text: string }>(
      "select l.speaker_raw, l.text from lines l join scenes s on s.id = l.scene_id where l.episode_id = $1 order by s.seq, l.seq",
      [ep.id],
    );
    parts.push(
      `<episode id="${seid}" title="${ep.title}">\n<wiki_summary>\n${ep.summary ?? ""}\n</wiki_summary>\n<transcript>\n` +
        lines.map((l) => `${l.speaker_raw}: ${l.text}`).join("\n") +
        `\n</transcript>\n</episode>`,
    );
  }
  return parts.join("\n\n");
}

/** Words outside blockquotes, so quoting a line doesn't count against length. */
function proseWords(answer: string): number {
  return answer
    .split("\n")
    .filter((l) => !l.trimStart().startsWith(">"))
    .join(" ")
    .split(/\s+/)
    .filter(Boolean).length;
}

async function answer(question: string) {
  let text = "";
  let followups: string[] = [];
  let cost = 0;
  const calls: { tool: string; input: Record<string, unknown> }[] = [];
  const started = Date.now();
  for await (const e of runChat([{ role: "user", content: question }])) {
    if (e.type === "text") text += e.delta;
    if (e.type === "status") calls.push({ tool: e.tool, input: e.input });
    if (e.type === "followups") followups = e.questions;
    if (e.type === "done") cost = e.costUsd;
    if (e.type === "error") throw new Error(e.message);
  }
  return { text: text.trim(), followups, cost, tools: calls.length, calls, seconds: (Date.now() - started) / 1000 };
}

async function judge(c: Case, src: string, a: { text: string; followups: string[] }) {
  const response = await anthropic.messages.parse({
    model: JUDGE_MODEL,
    max_tokens: 8000,
    output_config: { effort: "medium", format: zodOutputFormat(Verdict) },
    system: JUDGE_SYSTEM,
    messages: [
      {
        role: "user",
        content: [
          // Sources first and cached: both runs of a question (and both models,
          // within the cache window) reuse them.
          { type: "text", text: `<sources>\n${src}\n</sources>`, cache_control: { type: "ephemeral" } },
          {
            type: "text",
            text:
              `<question>${c.question}</question>\n<answer>\n${a.text}\n</answer>\n` +
              `<followups>\n${a.followups.join("\n")}\n</followups>`,
          },
        ],
      },
    ],
  });
  if (!response.parsed_output) throw new Error(`Judge returned no verdict for ${c.id}`);
  return { verdict: response.parsed_output, cost: estimateCost(JUDGE_MODEL, response.usage) };
}

async function runCase(c: Case) {
  const src = await sources(c.episodes);
  const out = [];
  for (let r = 0; r < runs; r++) {
    const a = await answer(c.question);
    const j = await judge(c, src, a);
    out.push({ id: c.id, run: r + 1, question: c.question, ...a, words: proseWords(a.text), ...j.verdict, judgeCost: j.cost });
    const bad = j.verdict.claims.filter((x) => x.verdict === "contradicted").length;
    console.log(`${c.id}#${r + 1}: ${proseWords(a.text)} words, ${bad} contradicted, voice ${j.verdict.voice}`);
  }
  return out;
}

// A few questions at a time keeps the run short without hammering rate limits.
const results: Awaited<ReturnType<typeof runCase>> = [];
const queue = [...cases];
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) results.push(...(await runCase(c)));
  }),
);
results.sort((a, b) => a.id.localeCompare(b.id) || a.run - b.run);

const outDir = path.join(REPO_ROOT, "evals/results");
await fs.mkdir(outDir, { recursive: true });
await fs.writeFile(path.join(outDir, `story-${config.model}.json`), JSON.stringify(results, null, 2));

const sum = (f: (r: (typeof results)[number]) => number) => results.reduce((s, r) => s + f(r), 0);
const n = results.length;
const claims = results.flatMap((r) => r.claims as Verdict["claims"]);
const fups = results.flatMap((r) => r.followups as Verdict["followups"]);
console.log(`\n${config.model}: ${n} answers`);
console.log(`  contradicted claims: ${claims.filter((x) => x.verdict === "contradicted").length} of ${claims.length}`);
console.log(`  answers with any contradiction: ${results.filter((r) => r.claims.some((x) => x.verdict === "contradicted")).length}`);
console.log(`  unsourced claims judged false: ${claims.filter((x) => x.verdict === "not_in_sources" && x.likely_true === "no").length}`);
console.log(`  follow-ups with false premise: ${fups.filter((f) => f.premise === "false").length} of ${fups.length}`);
console.log(`  didn't answer the question: ${results.filter((r) => !r.answers_question).length}`);
console.log(`  words: median ${[...results].sort((a, b) => a.words - b.words)[Math.floor(n / 2)]!.words}, over 90: ${results.filter((r) => r.words > 90).length}`);
console.log(`  voice avg: ${(sum((r) => r.voice) / n).toFixed(2)}`);
const checked = results.filter((r) => r.calls.some((c) => c.tool === "search_scripts" && c.input.episode)).length;
console.log(`  answers that checked a scene within the episode: ${checked} of ${n}`);
console.log(`  tool calls avg: ${(sum((r) => r.tools) / n).toFixed(1)}, seconds avg: ${(sum((r) => r.seconds) / n).toFixed(1)}`);
console.log(`  answer cost: $${sum((r) => r.cost).toFixed(2)} ($${(sum((r) => r.cost) / n).toFixed(3)}/answer), judge cost: $${sum((r) => r.judgeCost).toFixed(2)}`);
await closePool();
