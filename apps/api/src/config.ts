import { env, envNumber } from "@tp/core";

export const config = {
  port: envNumber("PORT", 8787),
  model: env("CLAUDE_MODEL", "claude-opus-5-5"),
  effort: env("CLAUDE_EFFORT", "high") as "low" | "medium" | "high",
  // Per model turn (thinking + answer). Keeps a single answer's cost bounded.
  maxTokens: envNumber("CLAUDE_MAX_TOKENS", 8000),
  // Max tool-call rounds per question.
  maxIterations: envNumber("CLAUDE_MAX_ITERATIONS", 8),
  dailyBudgetUsd: envNumber("DAILY_BUDGET_USD", 5),
  rateLimitPerMinute: envNumber("RATE_LIMIT_PER_MINUTE", 10),
  corsOrigins: env("CORS_ORIGIN", "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  turnstileSecret: env("TURNSTILE_SECRET_KEY", ""),
  trustProxy: env("TRUST_PROXY", "false") === "true",
  // Header holding the real client IP, set by the hosting proxy (e.g. "fly-client-ip").
  clientIpHeader: env("CLIENT_IP_HEADER", "").toLowerCase(),
  // Serve the built web app from the API (single deploy). Path to apps/web/dist.
  webDist: env("WEB_DIST", ""),
  // Conversation limits
  maxTurns: 12,
  maxUserChars: 1500,
  maxAssistantChars: 6000,
};

// Estimated USD per million tokens, for the daily budget cap. Cache writes
// bill at 1.25x input. Update if prices change.
const PRICES: Record<string, { input: number; output: number; cacheRead: number }> = {
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
};

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function estimateCost(model: string, u: Usage): number {
  const p = PRICES[model] ?? PRICES["claude-opus-5-5"]!;
  return (
    (u.input_tokens * p.input +
      (u.cache_creation_input_tokens ?? 0) * p.input * 1.25 +
      (u.cache_read_input_tokens ?? 0) * p.cacheRead +
      u.output_tokens * p.output) /
    1_000_000
  );
}
