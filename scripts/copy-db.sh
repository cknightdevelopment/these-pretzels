#!/usr/bin/env bash
# Copies the local database (docker compose, port 5433) to a hosted Postgres.
# Usage: TARGET_DATABASE_URL='postgres://…' scripts/copy-db.sh
# Run it in your own terminal so the connection string never lands in a log or chat.
# Replaces the target's tables (usage history is not copied, so the budget guard starts fresh). Uses the pgvector image's pg_dump/psql, so no local Postgres install is needed.
set -euo pipefail
: "${TARGET_DATABASE_URL:?Set TARGET_DATABASE_URL to the connection string of the hosted database}"
cd "$(dirname "$0")/.."

docker compose exec -T db pg_dump -U seinfeld -d seinfeld --no-owner --no-privileges --clean --if-exists \
  --exclude-table-data=usage_daily \
  | docker run --rm -i pgvector/pgvector:pg17 psql "$TARGET_DATABASE_URL" -v ON_ERROR_STOP=1 -q

docker run --rm pgvector/pgvector:pg17 psql "$TARGET_DATABASE_URL" -t -c \
  "select 'episodes: ' || count(*) from episodes union all select 'lines: ' || count(*) from lines union all select 'documents: ' || count(*) from documents"
