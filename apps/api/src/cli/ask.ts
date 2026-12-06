// Ask one question from the terminal: pnpm ask "Who said 'serenity now'?"
import { closePool } from "@sc/core";
import { runChat } from "../chat.ts";

const question = process.argv.slice(2).join(" ").trim();
if (!question) {
  console.error('Usage: pnpm ask "your Seinfeld question"');
  process.exit(1);
}

for await (const event of runChat([{ role: "user", content: question }])) {
  if (event.type === "status") process.stderr.write(`\x1b[2m→ ${event.label}\x1b[0m\n`);
  if (event.type === "text") process.stdout.write(event.delta);
  if (event.type === "followups") process.stderr.write(`\n\x1b[2m${event.questions.map((q) => `  ↳ ${q}`).join("\n")}\x1b[0m`);
  if (event.type === "done") {
    process.stderr.write(
      `\n\x1b[2m[${event.model}, stop: ${event.stopReason}, ` +
        `in ${event.usage.input_tokens} / cache read ${event.usage.cache_read_input_tokens ?? 0} / ` +
        `out ${event.usage.output_tokens} tokens, ~$${event.costUsd.toFixed(4)}]\x1b[0m\n`,
    );
  }
}
await closePool();
