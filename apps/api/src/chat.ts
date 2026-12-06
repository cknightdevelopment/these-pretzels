import Anthropic, { CredentialsError } from "@anthropic-ai/sdk";
import { config, estimateCost, type Usage } from "./config.ts";
import { SYSTEM_PROMPT } from "./prompt.ts";
import { FollowupExtractor } from "./followups.ts";
import { describeToolCall, tools } from "./tools.ts";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export type ChatEvent =
  | { type: "status"; label: string; tool: string; input: Record<string, unknown> }
  | { type: "text"; delta: string }
  | { type: "followups"; questions: string[] }
  | { type: "done"; stopReason: string | null; usage: Usage; costUsd: number; model: string }
  | { type: "error"; message: string };

// Reads ANTHROPIC_API_KEY, or an `ant auth login` profile for local dev.
const client = new Anthropic();

class TruncatedToolInput extends Error {}

/**
 * Answers the last user message in `history`, streaming events as they happen.
 * Claude calls the search tools as needed (the SDK tool runner drives the loop).
 */
export async function* runChat(history: ChatTurn[], signal?: AbortSignal): AsyncGenerator<ChatEvent> {
  const usage = {
    input_tokens: 0,
    output_tokens: 0,
    cache_creation_input_tokens: 0,
    cache_read_input_tokens: 0,
  };
  let stopReason: string | null = null;
  let model = config.model;
  let followups: string[] = [];

  let runner = client.beta.messages.toolRunner(
    {
      model: config.model,
      max_tokens: config.maxTokens,
      max_iterations: config.maxIterations,
      output_config: { effort: config.effort },
      // Cache the tools + system prompt, and (top-level) the growing conversation
      // inside the tool loop.
      cache_control: { type: "ephemeral" },
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools,
      messages: history.map((t) => ({ role: t.role, content: t.content })),
      // If a safety classifier declines, the API retries on a fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      stream: true,
    },
    { signal },
  );

  for (let attempt = 0; ; attempt++) {
    try {
      for await (const messageStream of runner) {
        const extractor = new FollowupExtractor();
        for await (const event of messageStream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            const delta = extractor.push(event.delta.text);
            if (delta) yield { type: "text", delta };
          }
        }
        const rest = extractor.finish();
        if (rest.text) yield { type: "text", delta: rest.text };
        if (rest.followups.length) followups = rest.followups;
        const message = await messageStream.finalMessage();
        attempt = 0;
        model = message.model;
        stopReason = message.stop_reason;
        usage.input_tokens += message.usage.input_tokens;
        usage.output_tokens += message.usage.output_tokens;
        usage.cache_creation_input_tokens += message.usage.cache_creation_input_tokens ?? 0;
        usage.cache_read_input_tokens += message.usage.cache_read_input_tokens ?? 0;

        const toolCalls = message.content.filter((b) => b.type === "tool_use");
        if (message.stop_reason === "max_tokens" && toolCalls.length) {
          throw new TruncatedToolInput("Tool input was cut off by max_tokens");
        }
        if (message.stop_reason === "refusal") break;
        // The runner executes these next; tell the UI what's happening.
        for (const call of toolCalls) {
          const input = (call.input ?? {}) as Record<string, unknown>;
          yield { type: "status", tool: call.name, input, label: describeToolCall(call.name, input) };
        }
      }
      break;
    } catch (err) {
      // Retry a dropped connection or unparseable tool input; API errors are final.
      if (err instanceof Anthropic.APIError || err instanceof CredentialsError || err instanceof TruncatedToolInput || signal?.aborted || attempt >= 2) {
        throw err;
      }
      runner = client.beta.messages.toolRunner({ ...runner.params }, { signal });
    }
  }

  if (stopReason === "refusal") {
    yield { type: "text", delta: "\n\nSorry, I can't help with that one. Try another Seinfeld question!" };
  } else if (stopReason === "max_tokens") {
    yield { type: "text", delta: "…\n\n(I ran out of room for this answer. Try asking something narrower.)" };
  }
  if (followups.length && stopReason === "end_turn") yield { type: "followups", questions: followups };
  yield { type: "done", stopReason, usage, costUsd: estimateCost(config.model, usage), model };
}

/** Friendly error text for the UI; details stay in the server log. */
export function publicErrorMessage(err: unknown): string {
  if (err instanceof Anthropic.RateLimitError) return "It's like waiting for a table at the Chinese restaurant in here. The bot is busy, so try again in a minute.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof CredentialsError) return "The server's Claude credentials aren't set up.";
  if (err instanceof Anthropic.APIError && (err.status ?? 0) >= 500)
    return "Claude is having trouble right now. Please try again shortly.";
  return "Serenity now! Something went wrong answering that. Please try again.";
}
