# Production

The live site, [thesepretzels.io](https://thesepretzels.io), runs as one container on Fly.io with a Neon Postgres database. Every push to `main` deploys automatically. Because the bot calls a paid API and is open to the public, most of the work here goes into abuse protection and spend control.

## Hosting

| Piece | Where | Notes |
|---|---|---|
| App | Fly.io, one always-on machine | Serves the API and the built React app. Config in [`fly.toml`](../fly.toml) |
| Database | Neon Postgres with pgvector | Loaded from a local database with [`scripts/copy-db.sh`](../scripts/copy-db.sh) |
| Bot check | Cloudflare Turnstile | Managed widget, visible only when Cloudflare needs a visitor to tick a box |
| Domain | `thesepretzels.io`, with `www` redirecting to the bare domain | TLS certificates from Fly |

The app runs as a single machine on purpose. The rate limiter keeps its counts in memory, and more machines would each count separately. More than one machine would need a shared store such as Redis.

The health check requests the home page, not the database, so the serverless database can scale to zero between visitors.

## The container

The [`Dockerfile`](../Dockerfile) is a two-stage build:

1. **Build stage:** installs dependencies, builds the web app and the API, and downloads the embedding model into the image. The server never downloads anything at startup.
2. **Runtime stage:** copies in only production dependencies, the built code, and the model. It removes ONNX Runtime binaries for other operating systems and CPU types, and runs as a non-root user.

The result is about half the size of a straightforward build, which cuts deploy time to a few minutes. At startup the server runs one embedding before it accepts traffic, so the first visitor never waits for the model to load.

## Deploys

[`deploy.yml`](../.github/workflows/deploy.yml) runs on every push to `main`:

1. **Check:** install, type-check every package, and build the web app.
2. **Deploy:** build the image on Fly's remote builder and roll it out. This runs only if the check passes.

Secrets (the database URL, the Anthropic API key, and the Turnstile secret) live in Fly's secret store, never in the repo. The Turnstile site key is public by design and is passed as a build argument.

## Abuse protection

Each question passes these checks, in [`server.ts`](../apps/api/src/server.ts) and [`guards.ts`](../apps/api/src/guards.ts), before Claude is called:

| Check | What it stops |
|---|---|
| Request schema and size limits | Questions over 1,500 characters, malformed history, more than 12 turns of context |
| Rate limit, 10 questions per minute per IP | Scripts hammering the API. Keyed on Fly's `Fly-Client-IP` header, which a client can't spoof the way it can `X-Forwarded-For` |
| Cloudflare Turnstile | Bots. The token is verified server-side with the visitor's IP |
| Daily spend cap | Runaway cost. After each answer the API records token usage per UTC day, and it refuses new questions once the day's estimated spend passes the cap |

Per-answer limits back these up: at most 8 tool rounds, capped output tokens, and capped tool result sizes ([The agent](agent.md#the-tool-loop)). Refusals are written in the show's voice ("No soup for you! That's too many questions in a minute.").

## Spend monitoring

- **Daily check.** [`spend-check.yml`](../.github/workflows/spend-check.yml) runs every day at 00:15 UTC. It posts a 7-day usage table to the run's summary page. If the previous day crossed the alert threshold, the run fails, which triggers GitHub's failure email. It connects as a database login that can only read the usage table.
- **On demand.** [`scripts/usage.sh`](../scripts/usage.sh) prints questions and spend per day from a terminal.
