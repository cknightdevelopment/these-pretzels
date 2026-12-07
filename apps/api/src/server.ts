import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyRequest } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import fastifyStatic from "@fastify/static";
import { z } from "zod/v4";
import { closePool, query, warmUpEmbeddings } from "@tp/core";
import { config } from "./config.ts";
import { publicErrorMessage, runChat, type ChatEvent } from "./chat.ts";
import { overBudget, recordUsage, verifyTurnstile } from "./guards.ts";

const app = Fastify({ logger: true, trustProxy: config.trustProxy, bodyLimit: 64 * 1024 });

// One canonical address: www.example.com/path -> https://example.com/path.
app.addHook("onRequest", async (request, reply) => {
  const host = request.headers.host;
  if (host?.startsWith("www.")) {
    return reply.redirect(`https://${host.slice(4)}${request.url}`, 301);
  }
});

if (config.corsOrigins.length) {
  await app.register(cors, { origin: config.corsOrigins });
}
// Behind a proxy that sets a trusted client-IP header (Fly-Client-IP on Fly.io),
// use it: the leftmost X-Forwarded-For entry can be forged by the client.
function clientIp(request: FastifyRequest): string {
  const header = config.clientIpHeader ? request.headers[config.clientIpHeader] : undefined;
  return (typeof header === "string" && header) || request.ip;
}

await app.register(rateLimit, { global: false, keyGenerator: clientIp });

const ChatBody = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1),
      }),
    )
    .min(1)
    .max(config.maxTurns * 2),
  turnstileToken: z.string().max(4096).optional(),
});

app.get("/api/health", async () => {
  await query("SELECT 1");
  return { ok: true };
});

app.post(
  "/api/chat",
  {
    config: {
      rateLimit: {
        max: config.rateLimitPerMinute,
        timeWindow: "1 minute",
        // The default body says only "Too Many Requests"; the web app shows `error` as is.
        errorResponseBuilder: () => ({
          statusCode: 429,
          error: "No soup for you! That's too many questions in a minute. Try again shortly.",
        }),
      },
    },
  },
  async (request, reply) => {
    const parsed = ChatBody.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: "Invalid request." });
    const { messages, turnstileToken } = parsed.data;

    const last = messages[messages.length - 1]!;
    if (last.role !== "user") return reply.code(400).send({ error: "Last message must be from the user." });
    if (last.content.length > config.maxUserChars) {
      return reply.code(400).send({ error: `Please keep questions under ${config.maxUserChars} characters.` });
    }
    if (!(await verifyTurnstile(turnstileToken, clientIp(request)))) {
      return reply.code(403).send({ error: "Bot check failed. Please refresh and try again." });
    }
    if (await overBudget()) {
      return reply
        .code(429)
        .send({ error: "I've talked enough about nothing for today. Come back tomorrow!" });
    }

    // Keep the most recent turns, trimmed, starting with a user turn.
    let history = messages.slice(-config.maxTurns).map((m) => ({
      role: m.role,
      content: m.content.slice(0, m.role === "user" ? config.maxUserChars : config.maxAssistantChars),
    }));
    while (history[0]?.role === "assistant") history = history.slice(1);

    // Server-sent events
    reply.hijack();
    reply.raw.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    const send = (event: ChatEvent) => reply.raw.write(`data: ${JSON.stringify(event)}\n\n`);

    // An SSE comment every 15s, so proxies don't close the stream during a long silent stretch.
    const heartbeat = setInterval(() => reply.raw.write(": ping\n\n"), 15_000);

    const abort = new AbortController();
    reply.raw.on("close", () => abort.abort());

    try {
      for await (const event of runChat(history, abort.signal)) {
        if (event.type === "done") {
          await recordUsage(event.usage, event.costUsd);
          request.log.info({ usage: event.usage, costUsd: event.costUsd, model: event.model }, "chat done");
        }
        if (!abort.signal.aborted) send(event);
      }
    } catch (err) {
      if (!abort.signal.aborted) {
        request.log.error(err, "chat failed");
        send({ type: "error", message: publicErrorMessage(err) });
      }
    } finally {
      clearInterval(heartbeat);
      reply.raw.end();
    }
  },
);

// Optional: serve the built React app from the same server (single deploy).
if (config.webDist && fs.existsSync(path.join(config.webDist, "index.html"))) {
  await app.register(fastifyStatic, { root: path.resolve(config.webDist), wildcard: false });
  app.setNotFoundHandler((request, reply) => {
    if (request.url.startsWith("/api/")) return reply.code(404).send({ error: "Not found" });
    return reply.sendFile("index.html");
  });
}

// Load the embedding model now rather than on the first question.
await warmUpEmbeddings();
await app.listen({ port: config.port, host: "0.0.0.0" });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    await app.close();
    await closePool();
    process.exit(0);
  });
}
