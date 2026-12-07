# Development

## Run locally

Requirements: Node 22+, pnpm 9+, and Docker (for Postgres).

```bash
pnpm install
cp .env.example .env          # skip if you already have .env
pnpm db:up                    # Postgres + pgvector on localhost:5433
pnpm ingest                   # schema, transcripts, wiki, embeddings (~5 min the first time)
```

Give the API access to Claude, either:

```bash
brew install anthropics/tap/ant
ant auth login                # browser sign-in to your Claude Console account, or
# set ANTHROPIC_API_KEY=... in .env
```

The Claude Console is separate from a claude.ai subscription. In production, use an API key stored in your host's secret store.

Then:

```bash
pnpm dev                      # API on :8787, web on http://localhost:5173
```

## Commands

| Command | Does |
|---|---|
| `pnpm ask "Who said serenity now?"` | Answers one question in the terminal, printing each tool call and the token usage |
| `pnpm --filter @tp/ingest smoke` | Runs every search function against the database, without calling Claude |
| `pnpm ingest:wiki` | Reloads just the wiki (cached in `data/raw/wiki.json`, delete it to refetch) |
| `pnpm ingest:scripts` | Reloads just the transcripts |
| `pnpm eval`, `pnpm eval:story` | Runs the [evals](evals.md). Both call the Claude API |
| `pnpm typecheck` | Type-checks every package |
| `scripts/copy-db.sh` | Copies the local database to the one in `TARGET_DATABASE_URL` ([Production](production.md)) |
| `scripts/usage.sh [days]` | Prints questions and spend per day |

## Configuration

Set these in `.env` locally, or as environment variables and secrets in production. Defaults are in [`config.ts`](../apps/api/src/config.ts).

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | local Docker | |
| `ANTHROPIC_API_KEY` | | Or `ant auth login` locally |
| `CLAUDE_MODEL` | `claude-opus-5-5` | See [Evals](evals.md) for why |
| `CLAUDE_EFFORT` | `high` | `low`, `medium`, or `high` |
| `DAILY_BUDGET_USD` | `5` | The API refuses questions for the rest of the UTC day once estimated spend passes this |
| `RATE_LIMIT_PER_MINUTE` | `10` | Per IP, in memory |
| `CLIENT_IP_HEADER` | empty | Header holding the real client IP, such as `fly-client-ip` |
| `TRUST_PROXY` | `false` | Set `true` behind a load balancer |
| `TURNSTILE_SECRET_KEY`, `VITE_TURNSTILE_SITE_KEY` | empty | Cloudflare Turnstile bot check. Off when empty |
| `CORS_ORIGIN` | empty | Only needed if the web app is on a different domain than the API |
| `WEB_DIST` | empty | Path to the built web app, to serve it from the API |

## Project layout

```
apps/web         React + Vite chat UI
apps/api         Fastify API, agent, and eval scripts
packages/core    Postgres access, local embeddings, search functions (shared)
packages/ingest  Download, load, and embed the data
db/schema.sql    Postgres schema (pgvector, full-text, trigram)
evals/           Eval questions
docs/            These docs
```
