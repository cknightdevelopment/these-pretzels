# Single container: API + built web app. Build: docker build -t seinfeld-chat .
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY packages packages
COPY apps apps
RUN pnpm install --frozen-lockfile
# Turnstile site key is public and baked into the web bundle at build time.
ARG VITE_TURNSTILE_SITE_KEY=""
ENV VITE_TURNSTILE_SITE_KEY=$VITE_TURNSTILE_SITE_KEY
RUN pnpm --filter @sc/web build && pnpm --filter @sc/api build
# Download the embedding model into the image so startup doesn't fetch it.
ENV APP_ROOT=/app
RUN pnpm --filter @sc/ingest exec tsx -e "import('@sc/core').then((m) => m.warmUpEmbeddings())"

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production APP_ROOT=/app WEB_DIST=/app/apps/web/dist TRUST_PROXY=true PORT=8787
COPY --from=build /app /app
EXPOSE 8787
CMD ["node", "apps/api/dist/server.js"]
