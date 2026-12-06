import { query, toVectorSql } from "./db.ts";
import { embedQuery } from "./embeddings.ts";
import { canonicalName } from "./characters.ts";

// Reciprocal rank fusion constant: combines keyword and vector rankings.
const RRF_K = 60;
const CANDIDATES = 40;

// OR together the query's (stemmed, stopword-free) terms so long natural-language
// questions still match; ts_rank_cd then rewards scenes that match more terms.
const OR_TSQUERY = `to_tsquery('simple', replace(plainto_tsquery('english', norm_text($2))::text, ' & ', ' | '))`;

export interface EpisodeRef {
  seid: string;
  title: string;
  season: number;
}

export interface SceneHit extends EpisodeRef {
  sceneId: number;
  setting: string | null;
  text: string;
  score: number;
}

export async function searchScenes(opts: {
  query: string;
  season?: number;
  /** Episode ID like S07E11: search inside one episode. */
  episode?: string;
  character?: string;
  limit?: number;
}): Promise<SceneHit[]> {
  const vector = await embedQuery(opts.query);
  const character = opts.character ? canonicalName(opts.character) : null;
  const rows = await query<{
    scene_id: number;
    setting: string | null;
    text: string;
    seid: string;
    title: string;
    season: number;
    score: number;
  }>(
    `WITH filtered AS (
       SELECT s.* FROM scenes s JOIN episodes e ON e.id = s.episode_id
       WHERE ($3::int IS NULL OR e.season = $3)
         AND ($6::text IS NULL OR e.seid = upper($6))
         AND ($4::text IS NULL OR EXISTS (
           SELECT 1 FROM lines l WHERE l.scene_id = s.id AND $4 = ANY (l.speakers)))
     ),
     vec AS (
       SELECT id, row_number() OVER (ORDER BY embedding <=> $1) AS r
       FROM filtered ORDER BY embedding <=> $1 LIMIT ${CANDIDATES}
     ),
     kw AS (
       SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, q) DESC) AS r
       FROM filtered, ${OR_TSQUERY} q
       WHERE tsv @@ q ORDER BY ts_rank_cd(tsv, q) DESC LIMIT ${CANDIDATES}
     ),
     fused AS (
       SELECT id, sum(1.0 / (${RRF_K} + r)) AS score
       FROM (SELECT * FROM vec UNION ALL SELECT * FROM kw) x GROUP BY id
     )
     SELECT s.id AS scene_id, s.setting, s.text, e.seid, e.title, e.season, f.score::float AS score
     FROM fused f JOIN scenes s ON s.id = f.id JOIN episodes e ON e.id = s.episode_id
     ORDER BY f.score DESC LIMIT $5`,
    [toVectorSql(vector), opts.query, opts.season ?? null, character, opts.limit ?? 6, opts.episode ?? null],
  );
  return rows.map((r) => ({
    sceneId: r.scene_id,
    setting: r.setting,
    text: r.text,
    seid: r.seid,
    title: r.title,
    season: r.season,
    score: r.score,
  }));
}

export interface QuoteHit extends EpisodeRef {
  speaker: string;
  line: string;
  context: { speaker: string; text: string }[];
  similarity: number;
}

/** Find who said a (possibly misremembered) line. */
export async function findQuote(opts: {
  text: string;
  character?: string;
  limit?: number;
}): Promise<QuoteHit[]> {
  const character = opts.character ? canonicalName(opts.character) : null;
  const hits = await query<{
    episode_id: number;
    seq: number;
    speaker_raw: string;
    text: string;
    seid: string;
    title: string;
    season: number;
    sim: number;
  }>(
    `SELECT l.episode_id, l.seq, l.speaker_raw, l.text, e.seid, e.title, e.season,
            word_similarity(norm_text($1), norm_text(l.text)) AS sim
     FROM lines l JOIN episodes e ON e.id = l.episode_id
     WHERE (l.tsv @@ plainto_tsquery('english', norm_text($1)) OR norm_text($1) <% norm_text(l.text))
       AND cardinality(l.speakers) > 0
       AND ($2::text IS NULL OR $2 = ANY (l.speakers))
     ORDER BY (l.tsv @@ phraseto_tsquery('english', norm_text($1))) DESC, sim DESC
     LIMIT $3`,
    [opts.text, character, opts.limit ?? 5],
  );

  return Promise.all(
    hits.map(async (h) => {
      const context = await query<{ speaker_raw: string; text: string }>(
        `SELECT speaker_raw, text FROM lines
         WHERE episode_id = $1 AND seq BETWEEN $2 - 2 AND $2 + 2 AND seq <> $2 ORDER BY seq`,
        [h.episode_id, h.seq],
      );
      return {
        seid: h.seid,
        title: h.title,
        season: h.season,
        speaker: h.speaker_raw,
        line: h.text,
        similarity: Number(h.sim.toFixed(2)),
        context: context.map((c) => ({ speaker: c.speaker_raw, text: c.text })),
      };
    }),
  );
}

export interface DocHit {
  pageTitle: string;
  section: string;
  url: string;
  kind: string;
  text: string;
  score: number;
}

export async function searchWiki(opts: {
  query: string;
  kind?: "episode" | "character" | "person" | "other";
  limit?: number;
}): Promise<DocHit[]> {
  const vector = await embedQuery(opts.query);
  const rows = await query<{
    page_title: string;
    section: string;
    url: string;
    kind: string;
    text: string;
    score: number;
  }>(
    `WITH filtered AS (
       SELECT * FROM documents WHERE ($3::text IS NULL OR kind = $3)
     ),
     vec AS (
       SELECT id, row_number() OVER (ORDER BY embedding <=> $1) AS r
       FROM filtered ORDER BY embedding <=> $1 LIMIT ${CANDIDATES}
     ),
     kw AS (
       SELECT id, row_number() OVER (ORDER BY ts_rank_cd(tsv, q) DESC) AS r
       FROM filtered, ${OR_TSQUERY} q
       WHERE tsv @@ q ORDER BY ts_rank_cd(tsv, q) DESC LIMIT ${CANDIDATES}
     ),
     title AS (
       -- Strong boost when the query names a page ("Kenny Bania", "The Contest").
       SELECT id, 1 AS r FROM filtered
       WHERE similarity(norm_text(page_title), norm_text($2)) > 0.6 AND chunk = 0
     ),
     fused AS (
       SELECT id, sum(1.0 / (${RRF_K} + r)) AS score
       FROM (SELECT * FROM vec UNION ALL SELECT * FROM kw UNION ALL SELECT * FROM title) x GROUP BY id
     )
     SELECT d.page_title, d.section, d.url, d.kind, d.text, f.score::float AS score
     FROM fused f JOIN documents d ON d.id = f.id
     ORDER BY f.score DESC LIMIT $4`,
    [toVectorSql(vector), opts.query, opts.kind ?? null, opts.limit ?? 6],
  );
  return rows.map((r) => ({
    pageTitle: r.page_title,
    section: r.section,
    url: r.url,
    kind: r.kind,
    text: r.text,
    score: r.score,
  }));
}

export interface Episode extends EpisodeRef {
  episode: number;
  airDate: string | null;
  writers: string[];
  directors: string[];
  summary: string | null;
  wikiUrl: string | null;
}

const EPISODE_COLUMNS = `seid, season, episode, title, to_char(air_date, 'YYYY-MM-DD') AS air_date,
  writers, directors, summary, wiki_url`;

type EpisodeRow = {
  seid: string;
  season: number;
  episode: number;
  title: string;
  air_date: string | null;
  writers: string[];
  directors: string[];
  summary: string | null;
  wiki_url: string | null;
};

const toEpisode = (r: EpisodeRow): Episode => ({
  seid: r.seid,
  season: r.season,
  episode: r.episode,
  title: r.title,
  airDate: r.air_date,
  writers: r.writers,
  directors: r.directors,
  summary: r.summary,
  wikiUrl: r.wiki_url,
});

/** Look up one episode by ID (S05E02), season + number, or approximate title. */
export async function getEpisode(opts: {
  title?: string;
  seid?: string;
  season?: number;
  episode?: number;
}): Promise<(Episode & { mainGuests: { speaker: string; lines: number }[] }) | null> {
  let rows: EpisodeRow[] = [];
  if (opts.seid) {
    rows = await query<EpisodeRow>(`SELECT ${EPISODE_COLUMNS} FROM episodes WHERE seid = upper($1)`, [
      opts.seid,
    ]);
  } else if (opts.season !== undefined && opts.episode !== undefined) {
    rows = await query<EpisodeRow>(
      `SELECT ${EPISODE_COLUMNS} FROM episodes WHERE season = $1 AND episode = $2`,
      [opts.season, opts.episode],
    );
  } else if (opts.title) {
    rows = await query<EpisodeRow>(
      `SELECT ${EPISODE_COLUMNS} FROM episodes
       WHERE similarity(norm_text(title), norm_text($1)) > 0.3
          OR norm_text(title) LIKE '%' || norm_text($1) || '%'
       ORDER BY similarity(norm_text(title), norm_text($1)) DESC LIMIT 1`,
      [opts.title.replace(/^the\s+/i, "The ")],
    );
  }
  const row = rows[0];
  if (!row) return null;
  const guests = await query<{ speaker: string; lines: number }>(
    `SELECT s AS speaker, count(*)::int AS lines
     FROM lines l JOIN episodes e ON e.id = l.episode_id, unnest(l.speakers) s
     WHERE e.seid = $1 AND s NOT IN ('JERRY', 'GEORGE', 'ELAINE', 'KRAMER')
     GROUP BY s ORDER BY lines DESC LIMIT 8`,
    [row.seid],
  );
  return { ...toEpisode(row), mainGuests: guests };
}

export async function listEpisodes(opts: {
  season?: number;
  writer?: string;
  director?: string;
  character?: string;
  titleContains?: string;
}): Promise<(EpisodeRef & { airDate: string | null; writers: string[]; characterLines?: number })[]> {
  const character = opts.character ? canonicalName(opts.character) : null;
  const rows = await query<{
    seid: string;
    title: string;
    season: number;
    air_date: string | null;
    writers: string[];
    character_lines: number | null;
  }>(
    `SELECT e.seid, e.title, e.season, to_char(e.air_date, 'YYYY-MM-DD') AS air_date, e.writers,
            CASE WHEN $4::text IS NULL THEN NULL ELSE
              (SELECT count(*)::int FROM lines l WHERE l.episode_id = e.id AND $4 = ANY (l.speakers)) END
              AS character_lines
     FROM episodes e
     WHERE ($1::int IS NULL OR e.season = $1)
       AND ($2::text IS NULL OR EXISTS (SELECT 1 FROM unnest(e.writers) w WHERE w ILIKE '%' || $2 || '%'))
       AND ($3::text IS NULL OR EXISTS (SELECT 1 FROM unnest(e.directors) d WHERE d ILIKE '%' || $3 || '%'))
       AND ($4::text IS NULL OR EXISTS (SELECT 1 FROM lines l WHERE l.episode_id = e.id AND $4 = ANY (l.speakers)))
       AND ($5::text IS NULL OR e.title ILIKE '%' || $5 || '%')
     ORDER BY e.season, e.episode`,
    [opts.season ?? null, opts.writer ?? null, opts.director ?? null, character, opts.titleContains ?? null],
  );
  return rows.map((r) => ({
    seid: r.seid,
    title: r.title,
    season: r.season,
    airDate: r.air_date,
    writers: r.writers,
    ...(r.character_lines !== null ? { characterLines: r.character_lines } : {}),
  }));
}

export interface CharacterStats {
  character: string;
  totalLines: number;
  totalWords: number;
  episodes: number;
  firstEpisode: EpisodeRef | null;
  lastEpisode: EpisodeRef | null;
  bySeason: { season: number; lines: number; episodes: number }[];
  topEpisodes: (EpisodeRef & { lines: number })[];
  note?: string;
}

export async function characterStats(name: string): Promise<CharacterStats | { error: string; similarNames: string[] }> {
  const character = canonicalName(name);
  const bySeason = await query<{ season: number; lines: number; episodes: number; words: number }>(
    `SELECT e.season, count(*)::int AS lines, count(DISTINCT e.id)::int AS episodes,
            sum(array_length(regexp_split_to_array(trim(l.text), '\\s+'), 1))::int AS words
     FROM lines l JOIN episodes e ON e.id = l.episode_id
     WHERE $1 = ANY (l.speakers) GROUP BY e.season ORDER BY e.season`,
    [character],
  );
  if (bySeason.length === 0) {
    const similar = await query<{ name: string }>(
      `SELECT DISTINCT s AS name FROM lines, unnest(speakers) s
       WHERE s LIKE '%' || $1 || '%' OR similarity(s, $1) > 0.4 LIMIT 10`,
      [character],
    );
    return { error: `No lines found for "${character}".`, similarNames: similar.map((s) => s.name) };
  }
  const episodes = await query<{ seid: string; title: string; season: number; lines: number }>(
    `SELECT e.seid, e.title, e.season, count(*)::int AS lines
     FROM lines l JOIN episodes e ON e.id = l.episode_id
     WHERE $1 = ANY (l.speakers) GROUP BY e.id ORDER BY e.season, e.episode`,
    [character],
  );
  const first = episodes[0];
  const last = episodes[episodes.length - 1];
  const ref = (e: typeof first) => (e ? { seid: e.seid, title: e.title, season: e.season } : null);
  return {
    character,
    totalLines: bySeason.reduce((n, s) => n + s.lines, 0),
    totalWords: bySeason.reduce((n, s) => n + (s.words ?? 0), 0),
    episodes: episodes.length,
    firstEpisode: ref(first),
    lastEpisode: ref(last),
    bySeason: bySeason.map(({ season, lines, episodes }) => ({ season, lines, episodes })),
    topEpisodes: [...episodes].sort((a, b) => b.lines - a.lines).slice(0, 5),
    note: "Counts are spoken lines in the transcripts. Episodes where a character appears without speaking are not counted.",
  };
}

export async function topSpeakers(opts: {
  season?: number;
  seid?: string;
  limit?: number;
}): Promise<{ speaker: string; lines: number; words: number; episodes: number }[]> {
  return query(
    `SELECT s AS speaker, count(*)::int AS lines,
            sum(array_length(regexp_split_to_array(trim(l.text), '\\s+'), 1))::int AS words,
            count(DISTINCT l.episode_id)::int AS episodes
     FROM lines l JOIN episodes e ON e.id = l.episode_id, unnest(l.speakers) s
     WHERE ($1::int IS NULL OR e.season = $1) AND ($2::text IS NULL OR e.seid = upper($2))
     GROUP BY s ORDER BY lines DESC LIMIT $3`,
    [opts.season ?? null, opts.seid ?? null, opts.limit ?? 10],
  );
}

/** Count lines containing a word or phrase, e.g. "how many times does anyone say 'yada yada'". */
export async function phraseCount(opts: {
  phrase: string;
  character?: string;
}): Promise<{ phrase: string; totalLines: number; bySpeaker: { speaker: string; lines: number }[]; episodes: (EpisodeRef & { lines: number })[] }> {
  const character = opts.character ? canonicalName(opts.character) : null;
  const pattern = `%${opts.phrase.toLowerCase().replace(/['’`]/g, "").replace(/[%_]/g, "")}%`;
  const bySpeaker = await query<{ speaker: string; lines: number }>(
    `SELECT s AS speaker, count(*)::int AS lines
     FROM lines l, unnest(l.speakers) s
     WHERE norm_text(l.text) LIKE $1 AND ($2::text IS NULL OR s = $2)
     GROUP BY s ORDER BY lines DESC LIMIT 15`,
    [pattern, character],
  );
  const episodes = await query<EpisodeRef & { lines: number }>(
    `SELECT e.seid, e.title, e.season, count(*)::int AS lines
     FROM lines l JOIN episodes e ON e.id = l.episode_id
     WHERE norm_text(l.text) LIKE $1 AND ($2::text IS NULL OR $2 = ANY (l.speakers))
     GROUP BY e.id ORDER BY lines DESC, e.season LIMIT 15`,
    [pattern, character],
  );
  const [total] = await query<{ n: number }>(
    `SELECT count(*)::int AS n FROM lines l
     WHERE norm_text(l.text) LIKE $1 AND cardinality(l.speakers) > 0 AND ($2::text IS NULL OR $2 = ANY (l.speakers))`,
    [pattern, character],
  );
  return { phrase: opts.phrase, totalLines: total?.n ?? 0, bySpeaker, episodes };
}
