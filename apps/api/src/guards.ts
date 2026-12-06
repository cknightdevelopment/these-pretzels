import { query } from "@tp/core";
import { config, type Usage } from "./config.ts";

const today = () => new Date().toISOString().slice(0, 10); // UTC day

export async function spentToday(): Promise<number> {
  const [row] = await query<{ cost_usd: string }>("SELECT cost_usd FROM usage_daily WHERE day = $1", [today()]);
  return row ? Number(row.cost_usd) : 0;
}

export async function overBudget(): Promise<boolean> {
  return (await spentToday()) >= config.dailyBudgetUsd;
}

export async function recordUsage(usage: Usage, costUsd: number): Promise<void> {
  const input =
    usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  await query(
    `INSERT INTO usage_daily (day, requests, input_tokens, output_tokens, cost_usd)
     VALUES ($1, 1, $2, $3, $4)
     ON CONFLICT (day) DO UPDATE SET
       requests = usage_daily.requests + 1,
       input_tokens = usage_daily.input_tokens + EXCLUDED.input_tokens,
       output_tokens = usage_daily.output_tokens + EXCLUDED.output_tokens,
       cost_usd = usage_daily.cost_usd + EXCLUDED.cost_usd`,
    [today(), input, usage.output_tokens, costUsd],
  );
}

/** Cloudflare Turnstile bot check. Disabled when no secret is configured (local dev). */
export async function verifyTurnstile(token: string | undefined, ip: string): Promise<boolean> {
  if (!config.turnstileSecret) return true;
  if (!token) return false;
  const body = new URLSearchParams({ secret: config.turnstileSecret, response: token, remoteip: ip });
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
  if (!res.ok) return false;
  const json = (await res.json()) as { success: boolean };
  return json.success;
}
