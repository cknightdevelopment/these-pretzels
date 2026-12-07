# These Pretzels

A chatbot that answers questions about Seinfeld: plots, quotes, characters, stats, and trivia. **Try it at [thesepretzels.io](https://thesepretzels.io).**

Claude doesn't answer from memory. It searches the full episode transcripts, episode metadata, and the Seinfeld fan wiki, then answers with episode titles and quotes copied from the scripts. A separate Claude judge grades the answers claim by claim against the source transcripts.

## Highlights

- **Retrieval-augmented generation (RAG) built from scratch.** Vector search (pgvector) and full-text search run in one Postgres query, merged with reciprocal rank fusion, plus fuzzy quote matching. [Data and search →](docs/data-and-search.md)
- **A tool-using agent.** Claude Opus 5.5 picks from eight typed search and counting tools, so it looks facts up and counts exactly instead of guessing. The model never writes SQL. [The agent →](docs/agent.md)
- **Eval-driven.** An LLM judge checks every claim against the episode transcript. Its findings shaped the prompt, the data, and the model choice. [Evals →](docs/evals.md)
- **Production-ready.** Streaming answers, bot protection, rate limiting, a daily spend cap, spend alerts, and automated deploys. [Production →](docs/production.md)

## How it works

1. You ask a question in the React app.
2. The Fastify API checks for bots, rate limits, and the spend cap, then starts Claude's tool loop.
3. Claude searches the transcripts, wiki, and episode data, checking key moments against the transcript.
4. The answer streams back as it's written, with a status line for each search and 2 or 3 follow-up questions as buttons.

[Architecture →](docs/architecture.md)

## Tech

TypeScript throughout · React 19 + Vite · Fastify 5 · Claude Opus 5.5 via the Anthropic SDK · Postgres + pgvector on Neon · local `bge-small` embeddings · Docker on Fly.io · GitHub Actions

## Run it locally

```bash
pnpm install && cp .env.example .env
pnpm db:up && pnpm ingest
ant auth login        # or set ANTHROPIC_API_KEY in .env
pnpm dev              # http://localhost:5173
```

Requires Node 22+, pnpm 9+, and Docker. See [Development](docs/development.md) for commands and configuration.

## Credits

- Transcripts: fan transcripts from seinology.com, via [The Seinfeld Chronicles](https://github.com/4m4n5/the-seinfeld-chronicles). The scripts are copyrighted by their owners, and this is a personal, non-commercial project.
- Wiki content: [Seinfeld Fandom wiki](https://seinfeld.fandom.com), CC BY-SA.
