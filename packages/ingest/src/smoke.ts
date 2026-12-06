// Exercises every search function against the loaded data, no AI involved.
// Usage: pnpm --filter @tp/ingest smoke
import {
  characterStats, closePool, findQuote, getEpisode, listEpisodes, phraseCount,
  searchScenes, searchWiki, topSpeakers,
} from "@tp/core";

const show = (label: string, value: unknown) =>
  console.log(`\n=== ${label}\n${JSON.stringify(value, null, 1).slice(0, 700)}`);

show("findQuote: serenity now", (await findQuote({ text: "serenity now", limit: 2 })).map((q) => [q.speaker, q.title, q.line]));
show("findQuote: pretzels thirsty", (await findQuote({ text: "these pretzels are making me thirsty", limit: 2 })).map((q) => [q.speaker, q.title, q.line]));
show("findQuote: no soup for you", (await findQuote({ text: "no soup for you", limit: 3 })).map((q) => [q.speaker, q.title, q.line]));
show("searchScenes: marine biologist", (await searchScenes({ query: "George pretends to be a marine biologist", limit: 3 })).map((s) => [s.title, s.score]));
show("searchScenes: puffy shirt", (await searchScenes({ query: "puffy shirt on the Today show", limit: 3 })).map((s) => [s.title, s.score]));
show("searchWiki: Kenny Bania", (await searchWiki({ query: "Who is Kenny Bania?", limit: 3 })).map((d) => [d.pageTitle, d.section]));
show("searchWiki: Susan death", (await searchWiki({ query: "how did Susan die", limit: 3 })).map((d) => [d.pageTitle, d.section]));
show("getEpisode: contest", await getEpisode({ title: "the contest" }));
show("listEpisodes: Larry Charles", (await listEpisodes({ writer: "Larry Charles" })).map((e) => e.title));
show("characterStats: Newman", await characterStats("Newman"));
show("topSpeakers: season 3", await topSpeakers({ season: 3, limit: 5 }));
show("phraseCount: yada yada", await phraseCount({ phrase: "yada yada" }));
await closePool();
