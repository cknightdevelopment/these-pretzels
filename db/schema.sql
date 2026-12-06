-- Idempotent schema. Applied by `pnpm db:migrate`.
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;

-- Strips apostrophes so "we're" and the transcripts' "were" match the same way.
CREATE OR REPLACE FUNCTION norm_text(t text) RETURNS text
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  AS $$ SELECT lower(regexp_replace(t, '[''’`]', '', 'g')) $$;

CREATE TABLE IF NOT EXISTS episodes (
  id          serial PRIMARY KEY,
  seid        text UNIQUE NOT NULL,          -- e.g. S05E02 (dataset numbering; pilot is S01E00)
  season      int NOT NULL,
  episode     int NOT NULL,
  title       text NOT NULL,
  air_date    date,
  writers     text[] NOT NULL DEFAULT '{}',
  directors   text[] NOT NULL DEFAULT '{}',
  summary     text,
  wiki_url    text
);
CREATE INDEX IF NOT EXISTS episodes_title_trgm ON episodes USING gin (norm_text(title) gin_trgm_ops);

CREATE TABLE IF NOT EXISTS scenes (
  id          serial PRIMARY KEY,
  episode_id  int NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  seq         int NOT NULL,
  setting     text,
  text        text NOT NULL,                 -- "JERRY: ...\nGEORGE: ..."
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', norm_text(text))) STORED,
  embedding   vector(384),
  UNIQUE (episode_id, seq)
);
CREATE INDEX IF NOT EXISTS scenes_tsv ON scenes USING gin (tsv);
-- No ANN index: ~3k scenes, so exact search is fast and filters stay accurate.

CREATE TABLE IF NOT EXISTS lines (
  id          serial PRIMARY KEY,
  episode_id  int NOT NULL REFERENCES episodes(id) ON DELETE CASCADE,
  scene_id    int NOT NULL REFERENCES scenes(id) ON DELETE CASCADE,
  seq         int NOT NULL,                  -- order within the episode
  speaker_raw text NOT NULL,                 -- as written, e.g. "JERRY & ELAINE"
  speakers    text[] NOT NULL DEFAULT '{}',  -- canonical names, e.g. {JERRY,ELAINE}; empty for stage directions
  text        text NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', norm_text(text))) STORED,
  UNIQUE (episode_id, seq)
);
CREATE INDEX IF NOT EXISTS lines_tsv ON lines USING gin (tsv);
CREATE INDEX IF NOT EXISTS lines_trgm ON lines USING gin (norm_text(text) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS lines_speakers ON lines USING gin (speakers);

-- Wiki (CC BY-SA) and other reference text, split into sections/chunks.
CREATE TABLE IF NOT EXISTS documents (
  id          serial PRIMARY KEY,
  source      text NOT NULL,                 -- 'fandom'
  page_title  text NOT NULL,
  section     text NOT NULL DEFAULT '',
  chunk       int NOT NULL DEFAULT 0,
  url         text NOT NULL,
  kind        text NOT NULL DEFAULT 'other', -- episode | character | person | other
  episode_id  int REFERENCES episodes(id) ON DELETE SET NULL,
  text        text NOT NULL,
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', norm_text(page_title || ' ' || coalesce(section, '') || ' ' || text))) STORED,
  embedding   vector(384),
  UNIQUE (source, page_title, section, chunk)
);
CREATE INDEX IF NOT EXISTS documents_tsv ON documents USING gin (tsv);
CREATE INDEX IF NOT EXISTS documents_title_trgm ON documents USING gin (norm_text(page_title) gin_trgm_ops);

-- Daily spend tracking for the budget cap.
CREATE TABLE IF NOT EXISTS usage_daily (
  day            date PRIMARY KEY,
  requests       int NOT NULL DEFAULT 0,
  input_tokens   bigint NOT NULL DEFAULT 0,
  output_tokens  bigint NOT NULL DEFAULT 0,
  cost_usd       numeric(12, 6) NOT NULL DEFAULT 0
);

-- Read-only role the API connects as in production (optional; see README).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'seinfeld_reader') THEN
    CREATE ROLE seinfeld_reader NOLOGIN;
  END IF;
END $$;
GRANT SELECT ON episodes, scenes, lines, documents TO seinfeld_reader;
GRANT SELECT, INSERT, UPDATE ON usage_daily TO seinfeld_reader;
