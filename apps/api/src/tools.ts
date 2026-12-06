import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import {
  characterStats,
  findQuote,
  getEpisode,
  listEpisodes,
  phraseCount,
  searchScenes,
  searchWiki,
  topSpeakers,
} from "@tp/core";

const MAX_RESULT_CHARS = 12_000;

/** Tool results go back to Claude as JSON; cap their size to bound cost. */
function result(value: unknown): string {
  const json = JSON.stringify(value);
  return json.length > MAX_RESULT_CHARS ? json.slice(0, MAX_RESULT_CHARS) + "…(truncated)" : json;
}

const season = z.number().int().min(1).max(9);
const character = z
  .string()
  .max(60)
  .describe('Character name as people say it, e.g. "Kramer", "Uncle Leo", "Mr. Peterman"');

export const tools = [
  betaZodTool({
    name: "search_scripts",
    description:
      "Search the episode transcripts for scenes about a topic, event, object or situation " +
      '(e.g. "George pretends to be a marine biologist", "the puffy shirt"). Returns transcript ' +
      "excerpts with episode IDs and titles. Use for plot details and finding which episode something happened in. " +
      "Pass episode to search inside one episode, e.g. to check exactly how a scene plays out.",
    inputSchema: z.object({
      query: z.string().min(2).max(300),
      season: season.optional(),
      episode: z.string().regex(/^S\d{2}E\d{2}$/i).optional().describe("Episode ID like S07E11"),
      character: character.optional().describe("Only scenes where this character speaks"),
      limit: z.number().int().min(1).max(10).optional(),
    }),
    run: async (input) => result(await searchScenes(input)),
  }),
  betaZodTool({
    name: "find_quote",
    description:
      "Find who said a specific line and in which episode. Tolerates misremembered wording. " +
      "Returns the matching line(s) with speaker, episode and the surrounding dialogue.",
    inputSchema: z.object({
      text: z.string().min(2).max(300).describe("The quote as the user remembers it"),
      character: character.optional(),
    }),
    run: async (input) => result(await findQuote(input)),
  }),
  betaZodTool({
    name: "search_wiki",
    description:
      "Search the Seinfeld fan wiki: character bios, actors and crew, episode plot summaries, " +
      "trivia, behind-the-scenes facts, running gags, places and objects. Prefer this for " +
      '"who is X", background, production and real-world questions.',
    inputSchema: z.object({
      query: z.string().min(2).max(300),
      kind: z.enum(["episode", "character", "person", "other"]).optional(),
      limit: z.number().int().min(1).max(10).optional(),
    }),
    run: async (input) => result(await searchWiki(input)),
  }),
  betaZodTool({
    name: "get_episode",
    description:
      "Get one episode's metadata: title, ID, air date, writers, directors, plot summary and " +
      "the guest characters with the most lines. Look up by approximate title, by ID like S05E02, " +
      "or by season and episode number.",
    inputSchema: z.object({
      title: z.string().max(120).optional(),
      seid: z.string().regex(/^S\d{2}E\d{2}$/i).optional(),
      season: season.optional(),
      episode: z.number().int().min(0).max(30).optional(),
    }),
    run: async (input) => result((await getEpisode(input)) ?? { error: "Episode not found" }),
  }),
  betaZodTool({
    name: "list_episodes",
    description:
      "List episodes matching filters: season, writer, director, a character who speaks in it, " +
      "or a word in the title. With a character filter, each episode includes that character's line count.",
    inputSchema: z.object({
      season: season.optional(),
      writer: z.string().max(60).optional(),
      director: z.string().max(60).optional(),
      character: character.optional(),
      titleContains: z.string().max(60).optional(),
    }),
    run: async (input) => {
      const episodes = await listEpisodes(input);
      return result({ count: episodes.length, episodes });
    },
  }),
  betaZodTool({
    name: "character_stats",
    description:
      "Exact counts for one character from the transcripts: total spoken lines and words, " +
      "number of episodes they speak in, first and last speaking episode, per-season breakdown, " +
      "and the episodes where they talk most. Use for any how-many / how-often question about a character.",
    inputSchema: z.object({ character }),
    run: async ({ character }) => result(await characterStats(character)),
  }),
  betaZodTool({
    name: "top_speakers",
    description: "Rank characters by number of spoken lines, for the whole series, one season, or one episode.",
    inputSchema: z.object({
      season: season.optional(),
      seid: z.string().regex(/^S\d{2}E\d{2}$/i).optional(),
      limit: z.number().int().min(1).max(25).optional(),
    }),
    run: async (input) => result(await topSpeakers(input)),
  }),
  betaZodTool({
    name: "phrase_count",
    description:
      'Count spoken lines containing a word or phrase (e.g. "yada yada", "Hello Newman"), ' +
      "broken down by speaker and by episode. Optionally only one character's lines.",
    inputSchema: z.object({
      phrase: z.string().min(2).max(80),
      character: character.optional(),
    }),
    run: async (input) => result(await phraseCount(input)),
  }),
];

/** Short human-readable label for the UI while a tool runs. */
export function describeToolCall(name: string, input: Record<string, unknown>): string {
  const q = (input.query ?? input.text ?? input.phrase ?? input.title ?? input.character ?? "") as string;
  switch (name) {
    case "search_scripts":
      return `Searching transcripts for “${q}”`;
    case "find_quote":
      return `Looking up who said “${q}”`;
    case "search_wiki":
      return `Searching the wiki for “${q}”`;
    case "get_episode":
      return `Looking up episode ${q || (input.seid as string) || ""}`.trim();
    case "list_episodes":
      return "Listing episodes";
    case "character_stats":
      return `Counting lines for ${q}`;
    case "top_speakers":
      return "Ranking characters by lines";
    case "phrase_count":
      return `Counting “${q}”`;
    default:
      return name;
  }
}
