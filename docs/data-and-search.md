# Data and search

The bot is only as good as what it can find. This doc covers where the data comes from, how it's cleaned and chunked, and how hybrid search ranks it.

## Sources

| Source | Stored as | Size |
|---|---|---|
| Fan transcripts from seinology.com, via [The Seinfeld Chronicles](https://github.com/4m4n5/the-seinfeld-chronicles) | `lines`: one row per spoken line, with canonical speaker names. `scenes`: chunks of consecutive lines | 54,276 lines, 2,493 scenes |
| Episode metadata (same dataset) | `episodes`: title, air date, writers, directors, plus the full wiki plot summary | 174 episodes |
| [Seinfeld Fandom wiki](https://seinfeld.fandom.com) (CC BY-SA) | `documents`: page sections, tagged as episode, character, person, or other | 3,211 sections from 954 pages |

The schema is in [`db/schema.sql`](../db/schema.sql).

## Ingest

`pnpm ingest` runs four steps from [`packages/ingest/src`](../packages/ingest/src). Each step is safe to re-run.

1. **[`migrate.ts`](../packages/ingest/src/migrate.ts)** applies the schema.
2. **[`scripts.ts`](../packages/ingest/src/scripts.ts)** loads episodes, lines, and scenes.
3. **[`wiki.ts`](../packages/ingest/src/wiki.ts)** pulls wiki pages through the MediaWiki API and parses the wikitext into sections.
4. **[`embed.ts`](../packages/ingest/src/embed.ts)** embeds any scene or section without a vector, in batches of 32.

The raw data needed cleanup before search worked well:

- **Scene chunks.** Most transcripts have no scene markers. Consecutive lines are grouped into windows of about 1,400 characters, which fits the embedding model's input. Real `[Setting: …]` markers start a new scene when they exist.
- **Wiki chunks.** Sections longer than 1,200 characters are split on paragraph boundaries. Each chunk keeps its heading's place on the page, so "Act 1" is stored as "Plot > Act 1".
- **Speaker names.** [`characters.ts`](../packages/core/src/characters.ts) maps aliases to one canonical name ("Cosmo", "Cosmo Kramer", and "Kramer" all become `KRAMER`). Lines spoken together ("JERRY & ELAINE") credit both speakers. That keeps counts and character filters correct.
- **Apostrophes.** The transcripts have them stripped ("Im", "dont"). A database function, `norm_text`, removes apostrophes from both the indexed text and the query, so "I'm" and "Im" always match.
- **A merged episode.** The dataset gives the pilot and "The Stakeout" the same ID and joins their transcripts. Ingest splits them at Jerry's opening stand-up line and gives the pilot `S01E00`.
- **Full plot summaries.** Each episode stores its whole wiki plot section, including subsections. An earlier version cut it at 2,500 characters, and the [story eval](evals.md) caught answers that got endings wrong as a result.

## Embeddings

[`embeddings.ts`](../packages/core/src/embeddings.ts) turns text into 384-number vectors using `bge-small-en-v1.5`. It runs in the API process on the CPU through transformers.js, and loads once at startup.

- **Context in each chunk.** Scenes are embedded with their episode title on top, and wiki chunks with their page and section title. A scene that never names the episode still embeds close to it.
- **Query prefix.** bge models expect a fixed instruction before queries ("Represent this sentence for searching relevant passages: "), but not before documents. The code follows that convention.
- **Exact search.** With about 5,700 vectors, Postgres compares the query against every one. An approximate (ANN) index would save little at this size and can return incomplete results when combined with filters like "only season 7".

## Hybrid search

`search_scripts` and `search_wiki` run as one SQL statement each, in [`search.ts`](../packages/core/src/search.ts):

1. **Filter** to the requested season, episode, kind, or speaking character.
2. **Vector search** takes the 40 nearest chunks by cosine distance. This finds passages with the same meaning, so "George pretends to be a marine biologist" finds the scene even when the transcript words differ.
3. **Keyword search** takes the 40 best full-text matches. The query's terms are OR'ed, so a long natural-language question still matches, and `ts_rank_cd` rewards chunks that match more terms. This catches exact names, objects, and rare words that embeddings blur.
4. **Reciprocal rank fusion (RRF)** merges the two lists. Each chunk scores `1 / (60 + rank)` in each list it appears in, summed. Chunks that rank well in either list rise, and chunks found by both rise furthest. RRF uses ranks, not raw scores, so the two very different scoring scales never need calibrating against each other.
5. **Title boost** (wiki only). A third list contains any page whose title closely matches the query, so "Kenny Bania" goes straight to his page.

## Quote and stats search

Not everything is a semantic search problem:

- **`findQuote`** handles misremembered lines with trigram fuzzy matching (`pg_trgm` `word_similarity`) alongside full-text search. Exact phrase matches rank first. Each hit returns the two lines before and after it for context.
- **`characterStats`, `topSpeakers`, `phraseCount`, `listEpisodes`** are plain aggregate queries over `lines`. They give exact counts, which a language model can't produce reliably by reading excerpts. When a name doesn't match, `characterStats` returns similar names so the model can retry.

`pnpm --filter @tp/ingest smoke` runs every search function against the database without calling Claude.

## Data caveats

- The transcripts are fan-made and may contain small transcription errors.
- Line counts include spoken lines only. A character who appears without speaking isn't counted.
- Episode IDs follow the dataset, so some two-part episodes are a single entry.
- The scripts are copyrighted by their owners, and this is a personal, non-commercial project. The bot is told to quote briefly and never reproduce whole scenes.
- Wiki content is CC BY-SA. The UI credits it, and answers can link to wiki pages.
