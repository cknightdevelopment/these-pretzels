# Architecture

These Pretzels is a retrieval-augmented chatbot. Claude answers from search results over the Seinfeld transcripts and fan wiki, not from memory. Everything (transcripts, wiki text, vectors, and usage tracking) lives in one Postgres database.

## How a question flows

```
Browser ──► API ──► Claude (tool loop) ──► search tools ──► Postgres + pgvector
   ▲                      │
   └──── streamed answer, tool status, follow-up questions (SSE)
```

1. **Browser** ([`apps/web`](../apps/web/src/App.tsx)) sends the question and recent chat history. A Cloudflare Turnstile check runs first and only shows a checkbox to suspicious visitors.
2. **API** ([`apps/api/src/server.ts`](../apps/api/src/server.ts)) validates the request, then checks the bot check, the per-IP rate limit, and the daily spend cap. It then opens a server-sent events (SSE) stream back to the browser.
3. **Claude Opus 5.5** ([`apps/api/src/chat.ts`](../apps/api/src/chat.ts)) runs a tool loop at high effort. It picks search tools, reads the results, and writes a short answer with 2 or 3 suggested follow-up questions. See [The agent](agent.md).
4. **Search tools** ([`packages/core/src/search.ts`](../packages/core/src/search.ts)) are fixed SQL functions: hybrid vector + keyword search, fuzzy quote matching, and exact counts. See [Data and search](data-and-search.md).
5. **The stream** carries text as it's written, a status line for each tool call ("Searching transcripts for 'marble rye'"), and the follow-up questions, which the UI shows as buttons.

## Layers

| Layer | Responsibility | Code |
|---|---|---|
| Ingest | Download transcripts and wiki, clean and chunk them, build embeddings | [`packages/ingest`](../packages/ingest/src) |
| Search | Hybrid search, quote matching, stats queries, the local embedding model | [`packages/core`](../packages/core/src), [`db/schema.sql`](../db/schema.sql) |
| Agent | System prompt, tool definitions, tool loop, follow-up parsing | [`prompt.ts`](../apps/api/src/prompt.ts), [`tools.ts`](../apps/api/src/tools.ts), [`chat.ts`](../apps/api/src/chat.ts), [`followups.ts`](../apps/api/src/followups.ts) |
| API and guardrails | HTTP + SSE, rate limit, spend cap, bot check, input limits | [`server.ts`](../apps/api/src/server.ts), [`guards.ts`](../apps/api/src/guards.ts), [`config.ts`](../apps/api/src/config.ts) |
| UI | Chat, streaming text, tool status, follow-up buttons, About page | [`apps/web/src`](../apps/web/src) |
| Evals | Keyword eval and judged story eval | [`apps/api/src/cli`](../apps/api/src/cli), [`evals/`](../evals) |
| Operations | Docker image, Fly.io config, CI/CD, spend check | [`Dockerfile`](../Dockerfile), [`fly.toml`](../fly.toml), [`.github/workflows`](../.github/workflows) |

## Tech stack

- **Language:** TypeScript end to end, in a pnpm monorepo. The search code in `packages/core` is shared by the API, the ingest scripts, and the evals.
- **Front end:** React 19, Vite, React Router.
- **API:** Fastify 5 on Node 24.
- **AI:** Claude Opus 5.5 through the Anthropic TypeScript SDK's tool runner. Embeddings come from `bge-small-en-v1.5`, which runs locally through transformers.js and ONNX Runtime.
- **Database:** Postgres with `pgvector` (vectors), `tsvector` (full-text), and `pg_trgm` (fuzzy matching). Hosted on Neon.
- **Hosting:** one Docker container on Fly.io, deployed by GitHub Actions. See [Production](production.md).

## Design choices

- **One database for everything.** Vector search, full-text search, and fuzzy matching all run in Postgres, often in the same SQL statement. There's no separate vector store to keep in sync.
- **The model never writes SQL.** Every tool is a parameterized query with a typed input schema, so the model can't run arbitrary queries and counts are always exact.
- **A local embedding model.** It runs inside the API process, so search needs no second AI service, and the corpus can be re-embedded at no cost.
- **One container.** The API serves the built React app too, so there's a single deploy and no CORS setup.
