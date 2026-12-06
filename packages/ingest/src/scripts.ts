// Loads episode metadata and transcripts ("The Seinfeld Chronicles", built from
// seinology.com fan transcripts) into episodes / scenes / lines.
import fs from "node:fs/promises";
import { parse } from "csv-parse/sync";
import { closePool, getPool, splitSpeakers } from "@sc/core";
import { cachedDownload } from "./download.ts";

const SOURCE = "https://raw.githubusercontent.com/4m4n5/the-seinfeld-chronicles/master";

// Scene chunks: most transcripts have no scene markers, so we group consecutive
// lines into windows of roughly this many characters (fits the embedding model).
const SCENE_CHARS = 1400;

interface ScriptRow {
  Character: string;
  Dialogue: string;
  SEID: string;
}
interface EpisodeRow {
  Season: string;
  EpisodeNo: string;
  Title: string;
  AirDate: string;
  Writers: string;
  Director: string;
  SEID: string;
}

interface Episode {
  seid: string;
  season: number;
  episode: number;
  title: string;
  airDate: string | null;
  writers: string[];
  directors: string[];
  rows: ScriptRow[];
}

function splitPeople(raw: string): string[] {
  return raw
    .replace(/\.$/, "")
    .split(/\s*(?:,|&|\band\b)\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isoDate(raw: string): string | null {
  const t = Date.parse(raw);
  return Number.isNaN(t) ? null : new Date(t).toISOString().slice(0, 10);
}

async function readCsv<T>(file: string): Promise<T[]> {
  return parse(await fs.readFile(file), { columns: true, skip_empty_lines: true }) as T[];
}

const scriptsFile = await cachedDownload(`${SOURCE}/scripts.csv`, "scripts.csv");
const episodesFile = await cachedDownload(`${SOURCE}/episode_info.csv`, "episode_info.csv");
const scriptRows = await readCsv<ScriptRow>(scriptsFile);
const episodeRows = await readCsv<EpisodeRow>(episodesFile);

// Normalize SEIDs like "S01E01" and group script rows by episode.
const rowsBySeid = new Map<string, ScriptRow[]>();
for (const row of scriptRows) {
  const list = rowsBySeid.get(row.SEID) ?? [];
  list.push(row);
  rowsBySeid.set(row.SEID, list);
}

// The dataset gives both the pilot ("Good News, Bad News") and "The Stakeout"
// the ID S01E01, and concatenates their transcripts. Split them: the Stakeout
// starts with Jerry's supermarket stand-up bit.
const combined = rowsBySeid.get("S01E01") ?? [];
let split = combined.findIndex((r) => r.Dialogue.startsWith("So, Im on line at the supermarket"));
if (split < 0) split = 211;
rowsBySeid.set("S01E00", combined.slice(0, split));
rowsBySeid.set("S01E01", combined.slice(split));

const episodes: Episode[] = episodeRows.map((e) => {
  const isPilot = e.Title === "Good News, Bad News";
  const seid = isPilot ? "S01E00" : e.SEID;
  return {
    seid,
    season: Number(e.Season),
    episode: isPilot ? 0 : Number(e.EpisodeNo),
    title: decodeEntities(e.Title).trim(),
    airDate: isoDate(e.AirDate),
    writers: splitPeople(e.Writers),
    directors: splitPeople(e.Director),
    rows: rowsBySeid.get(seid) ?? [],
  };
});

interface Scene {
  setting: string | null;
  lines: { speakerRaw: string; speakers: string[]; text: string }[];
}

function formatLine(l: Scene["lines"][number]): string {
  return l.speakers.length ? `${l.speakerRaw}: ${l.text}` : l.text;
}

function toScenes(rows: ScriptRow[]): Scene[] {
  const scenes: Scene[] = [];
  let current: Scene = { setting: null, lines: [] };
  let size = 0;
  const flush = () => {
    if (current.lines.length) scenes.push(current);
  };
  for (const row of rows) {
    const character = row.Character.trim();
    const text = row.Dialogue.trim();
    if (/^\[setting/i.test(character)) {
      flush();
      current = { setting: text.replace(/^[:\s]+|\]$/g, ""), lines: [] };
      size = 0;
      continue;
    }
    const speakers = splitSpeakers(character);
    // Stage directions arrive split across the two columns; rejoin them.
    const line = {
      speakerRaw: character,
      speakers,
      text: speakers.length ? text : `${character} ${text}`.trim(),
    };
    if (size > SCENE_CHARS) {
      flush();
      current = { setting: current.setting, lines: [] };
      size = 0;
    }
    current.lines.push(line);
    size += formatLine(line).length;
  }
  flush();
  return scenes;
}

const pool = getPool();
const client = await pool.connect();
try {
  await client.query("BEGIN");
  let lineCount = 0;
  let sceneCount = 0;
  for (const ep of episodes) {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO episodes (seid, season, episode, title, air_date, writers, directors)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (seid) DO UPDATE SET season = EXCLUDED.season, episode = EXCLUDED.episode,
         title = EXCLUDED.title, air_date = EXCLUDED.air_date, writers = EXCLUDED.writers,
         directors = EXCLUDED.directors
       RETURNING id`,
      [ep.seid, ep.season, ep.episode, ep.title, ep.airDate, ep.writers, ep.directors],
    );
    const episodeId = rows[0]!.id;
    await client.query("DELETE FROM scenes WHERE episode_id = $1", [episodeId]);

    const scenes = toScenes(ep.rows);
    const sceneIds = await client.query<{ id: number; seq: number }>(
      `INSERT INTO scenes (episode_id, seq, setting, text)
       SELECT $1, seq, setting, text FROM unnest($2::int[], $3::text[], $4::text[]) AS t(seq, setting, text)
       RETURNING id, seq`,
      [
        episodeId,
        scenes.map((_, i) => i),
        scenes.map((s) => s.setting),
        scenes.map((s) => (s.setting ? `[${s.setting}]\n` : "") + s.lines.map(formatLine).join("\n")),
      ],
    );
    const idBySeq = new Map(sceneIds.rows.map((r) => [r.seq, r.id]));

    const flat = scenes.flatMap((s, i) => s.lines.map((l) => ({ ...l, sceneId: idBySeq.get(i)! })));
    await client.query(
      `INSERT INTO lines (episode_id, scene_id, seq, speaker_raw, speakers, text)
       SELECT $1, scene_id, seq, speaker_raw, string_to_array(speakers, '|'), text
       FROM unnest($2::int[], $3::int[], $4::text[], $5::text[], $6::text[])
         AS t(scene_id, seq, speaker_raw, speakers, text)`,
      [
        episodeId,
        flat.map((l) => l.sceneId),
        flat.map((_, i) => i),
        flat.map((l) => l.speakerRaw),
        flat.map((l) => l.speakers.join("|")),
        flat.map((l) => l.text),
      ],
    );
    sceneCount += scenes.length;
    lineCount += flat.length;
  }
  await client.query("COMMIT");
  console.log(`Loaded ${episodes.length} episodes, ${sceneCount} scenes, ${lineCount} lines.`);
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  client.release();
  await closePool();
}

/** The episode CSV has a few HTML entities in titles ("The Mom &amp; Pop Store"). */
function decodeEntities(s: string): string {
  return s.replace(/&(amp|quot|#39|apos);/g, (_, e: string) => ({ amp: "&", quot: '"', "#39": "'", apos: "'" })[e]!);
}
