// Loads the Seinfeld Fandom wiki (CC BY-SA) into `documents`, and fills in
// episode summaries + wiki links. Raw pages are cached in data/raw/wiki.json.
import fs from "node:fs/promises";
import path from "node:path";
import wtf from "wtf_wikipedia";
import { closePool, getPool } from "@tp/core";
import { RAW_DIR, USER_AGENT } from "./download.ts";

const API = "https://seinfeld.fandom.com/api.php";
const WIKI_BASE = "https://seinfeld.fandom.com/wiki/";
const CACHE = path.join(RAW_DIR, "wiki.json");
const CHUNK_CHARS = 1200;
const SKIP_SECTIONS = /^(gallery|references|external links|see also|navigation|notes|sources|videos?)$/i;

interface WikiPage {
  title: string;
  categories: string[];
  wikitext: string;
}

async function fetchAllPages(): Promise<WikiPage[]> {
  const pages = new Map<number, WikiPage>();
  let cont: Record<string, string> = {};
  for (let batch = 1; ; batch++) {
    const params = new URLSearchParams({
      action: "query",
      generator: "allpages",
      gapnamespace: "0",
      gapfilterredir: "nonredirects",
      gaplimit: "50",
      prop: "revisions|categories",
      rvprop: "content",
      rvslots: "main",
      cllimit: "max",
      format: "json",
      formatversion: "2",
      ...cont,
    });
    const res = await fetch(`${API}?${params}`, { headers: { "user-agent": USER_AGENT } });
    if (!res.ok) throw new Error(`Wiki API ${res.status}`);
    const json = (await res.json()) as {
      continue?: Record<string, string>;
      query?: {
        pages: {
          pageid: number;
          title: string;
          categories?: { title: string }[];
          revisions?: { slots: { main: { content: string } } }[];
        }[];
      };
    };
    for (const p of json.query?.pages ?? []) {
      const existing = pages.get(p.pageid) ?? { title: p.title, categories: [], wikitext: "" };
      existing.categories.push(...(p.categories ?? []).map((c) => c.title.replace(/^Category:/, "")));
      const content = p.revisions?.[0]?.slots.main.content;
      if (content) existing.wikitext = content;
      pages.set(p.pageid, existing);
    }
    process.stdout.write(`\rFetched ${pages.size} wiki pages (batch ${batch})`);
    if (!json.continue) break;
    cont = json.continue;
    await new Promise((r) => setTimeout(r, 400)); // be polite
  }
  process.stdout.write("\n");
  return [...pages.values()].filter((p) => p.wikitext);
}

async function loadPages(): Promise<WikiPage[]> {
  try {
    return JSON.parse(await fs.readFile(CACHE, "utf8")) as WikiPage[];
  } catch {
    const pages = await fetchAllPages();
    await fs.mkdir(RAW_DIR, { recursive: true });
    await fs.writeFile(CACHE, JSON.stringify(pages));
    return pages;
  }
}

function kindOf(categories: string[]): string {
  const c = categories.join("|").toLowerCase();
  if (/\bepisodes?\b/.test(c)) return "episode";
  if (/\bcharacters?\b/.test(c)) return "character";
  if (/\b(cast|crew|people|actors?|actresses|writers?|directors?)\b/.test(c)) return "person";
  return "other";
}

/** Fandom infoboxes are plain templates ({{Episode|writer = ...}}); turn the first one into text. */
function infoboxText(wikitext: string): string | null {
  const match = wikitext.match(/^\s*\{\{([^|}\n]+)\s*\n?((?:\s*\|[^\n]*\n?)+)\}\}/);
  if (!match?.[2]) return null;
  const fields = match[2]
    .split(/\n\s*\|/)
    .map((f) => f.replace(/^\s*\|/, ""))
    .map((f) => {
      const eq = f.indexOf("=");
      if (eq < 0) return null;
      const key = f.slice(0, eq).trim();
      const value = wtf(f.slice(eq + 1).trim()).text().replace(/\s+/g, " ").trim();
      if (!key || !value || /^(image|caption|imagesize|width)$/i.test(key) || /\.(jpe?g|png|gif)$/i.test(value)) return null;
      return `${key}: ${value}`;
    })
    .filter(Boolean);
  return fields.length ? fields.join("\n") : null;
}

function chunk(text: string): string[] {
  if (text.length <= CHUNK_CHARS) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const para of text.split(/\n+/)) {
    if (current && current.length + para.length > CHUNK_CHARS) {
      chunks.push(current.trim());
      current = "";
    }
    current += para + "\n";
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

interface Doc {
  pageTitle: string;
  section: string;
  chunk: number;
  url: string;
  kind: string;
  text: string;
}

const PLOT_SECTION = /plot|synopsis|summary|story/i;
const MAX_SUMMARY_CHARS = 16_000;

function pageToDocs(page: WikiPage): { docs: Doc[]; summary: string | null } {
  const url = WIKI_BASE + encodeURIComponent(page.title.replace(/ /g, "_"));
  const kind = kindOf(page.categories);
  const doc = wtf(page.wikitext);
  const docs: Doc[] = [];
  const plot: string[] = [];

  const info = infoboxText(page.wikitext);
  if (info) docs.push({ pageTitle: page.title, section: "Infobox", chunk: 0, url, kind, text: info });

  // Keep parent section titles so "Act 1" reads as "Plot > Act 1".
  const trail: string[] = [];
  for (const section of doc.sections()) {
    const title = section.title() || "Introduction";
    trail.length = section.depth();
    trail.push(title);
    if (trail.some((t) => SKIP_SECTIONS.test(t))) continue;
    const text = section.text({}).replace(/\n{3,}/g, "\n\n").trim();
    if (text.length < 40) continue;
    const name = trail.join(" > ");
    chunk(text).forEach((t, i) => docs.push({ pageTitle: page.title, section: name, chunk: i, url, kind, text: t }));
    // Whole plot, including subsections like "Plot > Act 1", so the ending isn't lost.
    if (kind === "episode" && PLOT_SECTION.test(trail[0] ?? "")) plot.push(trail.length > 1 ? `${title}\n${text}` : text);
  }
  let summary = plot.join("\n\n") || null;
  if (kind === "episode" && !summary) summary = docs.find((d) => d.section === "Introduction")?.text ?? null;
  // Safety cap only: the longest plot section is about 6k characters.
  return { docs, summary: summary ? summary.slice(0, MAX_SUMMARY_CHARS) : null };
}

// Title key that survives the differences between the transcript dataset and the
// wiki: "The Trip (2)" / "The Trip, Part 2", "The Stakeout" / "The Stake Out",
// "The Friars Club (a.k.a. The Gypsies)" / "The Friar's Club".
function titleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/\(a\.k\.a\..*?\)/g, "")
    .replace(/\((\d)\)|,?\s*part\s*(\d)/g, (_, a: string, b: string) => ` ${a ?? b}`)
    .replace(/[^a-z0-9]/g, "");
}

// Wiki titles that don't match a transcript title at all.
const WIKI_ALIASES: Record<string, string> = { "The Seinfeld Chronicles": "S01E00" };

const pages = await loadPages();
const pool = getPool();
const client = await pool.connect();
try {
  const episodeKeys = new Map<string, number>();
  const { rows: allEpisodes } = await client.query<{ id: number; seid: string; title: string }>(
    "SELECT id, seid, title FROM episodes",
  );
  for (const e of allEpisodes) episodeKeys.set(titleKey(e.title), e.id);
  for (const [wikiTitle, seid] of Object.entries(WIKI_ALIASES)) {
    const e = allEpisodes.find((x) => x.seid === seid);
    if (e) episodeKeys.set(titleKey(wikiTitle), e.id);
  }
  const findEpisode = (title: string): number | null => {
    const key = titleKey(title);
    // "The Finale, Part 1" -> the single "The Finale" transcript.
    return episodeKeys.get(key) ?? (/\d$/.test(key) ? episodeKeys.get(key.slice(0, -1)) : undefined) ?? null;
  };
  const summarized = new Set<number>();

  await client.query("BEGIN");
  await client.query("DELETE FROM documents WHERE source = 'fandom'");
  let total = 0;
  let linked = 0;
  for (const page of pages) {
    const { docs, summary } = pageToDocs(page);
    if (!docs.length) continue;
    // Link episode pages to the transcript episode with the closest title.
    let episodeId: number | null = null;
    if (docs[0]!.kind === "episode") {
      episodeId = findEpisode(page.title);
      // For merged two-parters keep the first part's page as the summary.
      if (episodeId && !summarized.has(episodeId)) {
        summarized.add(episodeId);
        linked++;
        await client.query(`UPDATE episodes SET summary = $2, wiki_url = $3 WHERE id = $1`, [
          episodeId,
          summary,
          docs[0]!.url,
        ]);
      }
    }
    await client.query(
      `INSERT INTO documents (source, page_title, section, chunk, url, kind, episode_id, text)
       SELECT 'fandom', $1, section, chunk, $2, $3, $4, text
       FROM unnest($5::text[], $6::int[], $7::text[]) AS t(section, chunk, text)
       ON CONFLICT (source, page_title, section, chunk) DO NOTHING`,
      [
        page.title,
        docs[0]!.url,
        docs[0]!.kind,
        episodeId,
        docs.map((d) => d.section),
        docs.map((d) => d.chunk),
        docs.map((d) => d.text),
      ],
    );
    total += docs.length;
  }
  await client.query("COMMIT");
  const { rows } = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM episodes WHERE summary IS NULL`);
  console.log(
    `Loaded ${total} wiki chunks from ${pages.length} pages; linked ${linked} episode pages. ` +
      `${rows[0]?.n ?? 0} episodes still have no summary.`,
  );
} catch (err) {
  await client.query("ROLLBACK");
  throw err;
} finally {
  client.release();
  await closePool();
}
