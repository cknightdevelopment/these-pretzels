# Ask About Nothing

A chatbot that answers questions about Seinfeld: episodes, quotes, characters, stats and trivia.

Claude answers questions by calling search tools over:

- **Transcripts** of all episodes (fan transcripts from seinology.com, via [The Seinfeld Chronicles](https://github.com/4m4n5/the-seinfeld-chronicles))
- **Episode metadata** (titles, air dates, writers, directors)
- **The [Seinfeld Fandom wiki](https://seinfeld.fandom.com)** (CC BY-SA): plot summaries, characters, cast, trivia

```
apps/web        React + Vite chat UI
apps/api        Fastify API: /api/chat streams answers over server-sent events
packages/core   Postgres access, local embeddings, search functions (shared)
packages/ingest Download + load + embed the data
db/schema.sql   Postgres schema (pgvector + full-text + trigram)
evals/          Test questions with expected answers
```

## How it works

Everything lives in one Postgres database:

| Question type | How it's answered |
|---|---|
| "Who said 'serenity now'?" | `find_quote`: full-text + trigram search over 54k transcript lines |
| "Episode where George is a marine biologist" | `search_scripts`: hybrid search (keyword + vector, fused with reciprocal rank fusion) over ~2.5k scene chunks |
| "Who is Kenny Bania?" | `search_wiki`: hybrid search over ~3.2k wiki sections |
| "How many episodes is Newman in?" | `character_stats`, `top_speakers`, `phrase_count`, `list_episodes`: fixed SQL queries (the model never writes SQL) |
| "Who wrote The Contest?" | `get_episode` |

Embeddings come from a small local model (`bge-small-en-v1.5`, via transformers.js), so you don't need a second API key. Claude (`claude-opus-5-5` by default) runs the tool loop with the Anthropic SDK's tool runner. The system prompt and tools are prompt-cached.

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
ant auth login                # browser sign-in to your Claude Console account (no key to manage), or
# set ANTHROPIC_API_KEY=... in .env
```

The Claude Console is separate from a claude.ai subscription, and usage is billed to the Console organization. In production, use an API key stored in your host's secret store.

Then:

```bash
pnpm dev                      # API on :8787, web on http://localhost:5173
pnpm ask "Who said serenity now?"   # one question from the terminal, shows tool calls + cost
```

Other commands:

```bash
pnpm --filter @sc/ingest smoke   # exercise every search function, no AI, no cost
pnpm ingest:wiki                 # reload just the wiki (cached in data/raw/wiki.json; delete to refetch)
pnpm eval                        # run evals/questions.json against the model (costs money)
pnpm eval --filter stats         # just one category
pnpm eval:story                  # story questions graded against transcripts by an Opus judge (~$4)
pnpm typecheck
```

## Configuration (.env)

| Variable | Default | Notes |
|---|---|---|
| `DATABASE_URL` | local docker | |
| `ANTHROPIC_API_KEY` | | Or `ant auth login` locally |
| `CLAUDE_MODEL` | `claude-opus-5-5` | `claude-sonnet-5-5` / `claude-haiku-5-5` are cheaper |
| `CLAUDE_EFFORT` | `high` | `medium` is a little cheaper; `high` made fewer factual mistakes in `pnpm eval:story` |
| `DAILY_BUDGET_USD` | `5` | API refuses questions for the rest of the UTC day once estimated spend passes this |
| `RATE_LIMIT_PER_MINUTE` | `10` | Per IP, in memory (one instance) |
| `TURNSTILE_SECRET_KEY` / `VITE_TURNSTILE_SITE_KEY` | empty | Cloudflare Turnstile bot check; off when empty |
| `CORS_ORIGIN` | empty | Only needed if the web app is on a different domain than the API |
| `TRUST_PROXY` | `false` | Set `true` behind a load balancer so rate limits see real client IPs |

Per-request caps: 8,000 output tokens per model turn, 8 tool rounds, 12 turns of history, 1,500-character questions (see `apps/api/src/config.ts`).

## Cost

A question takes one to three model calls. Measured per story question: Opus 5.5 ~$0.05, Sonnet 5.5 ~$0.02, Haiku 5.5 ~$0.002. Sonnet made about twice as many factual mistakes as Opus in `pnpm eval:story`; Haiku invented details. Use `pnpm ask` to see the real cost of a question, and run `pnpm eval` with each model before deciding.

Also set a monthly spend limit in the Claude Console as a backstop to `DAILY_BUDGET_USD`.

## Deploy

One container serves the API and the built web app (see `Dockerfile`):

1. **Database**: create a Postgres with pgvector (Neon and Supabase both have free tiers). Load it from your machine:
   `DATABASE_URL=postgres://...neon... pnpm ingest`
2. **App**: deploy the Dockerfile to Fly.io, Render or Railway. It needs a long-running server for streaming, not serverless functions. Set `DATABASE_URL`, `ANTHROPIC_API_KEY`, `DAILY_BUDGET_USD`, and the Turnstile keys. Pass `VITE_TURNSTILE_SITE_KEY` as a build arg.
3. Optional hardening: have the app connect as a login role that is granted `seinfeld_reader` (created by the schema: read-only on content, write only on `usage_daily`).

If you run more than one instance, move rate limiting to Redis (`@fastify/rate-limit` supports it).

## Data notes and licensing

- Transcripts are fan-made and the transcript files have apostrophes stripped ("Im", "dont"). Search normalizes apostrophes on both sides so this doesn't matter.
- Episode IDs follow the dataset: the pilot is `S01E00`, and some two-part episodes are a single entry.
- Line counts include only spoken lines.
- The scripts are copyrighted by their owners. This project is for personal, non-commercial use. The bot is told to quote briefly and not reproduce whole scenes.
- Wiki content is CC BY-SA. The UI credits it, and the bot can link to wiki pages.
