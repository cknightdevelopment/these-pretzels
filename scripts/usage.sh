#!/usr/bin/env bash
# Shows Claude spend per day from the production database.
# Usage: scripts/usage.sh [days]   (default 14; needs `neonctl auth`, or set DATABASE_URL)
set -euo pipefail
days=${1:-14}
[[ $days =~ ^[0-9]+$ ]] || { echo "days must be a number" >&2; exit 1; }
url=${DATABASE_URL:-$(neonctl connection-string --project-id "${NEON_PROJECT_ID:-autumn-frog-41763510}")}
docker run --rm pgvector/pgvector:pg17 psql "$url" -q \
  -c "select day, requests as questions, round(cost_usd, 2) as cost_usd,
             round(cost_usd / nullif(requests, 0), 3) as per_question
      from usage_daily where day > current_date - $days order by day desc" \
  -c "select coalesce(round(sum(cost_usd), 2), 0) as total_usd, coalesce(sum(requests), 0) as questions
      from usage_daily where day > current_date - $days"
