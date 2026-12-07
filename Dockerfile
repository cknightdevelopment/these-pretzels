# Single container: API + built web app. Build: docker build -t these-pretzels .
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
RUN pnpm --filter @tp/web build && pnpm --filter @tp/api build
# Download the embedding model into the image so startup doesn't fetch it.
ENV APP_ROOT=/app
RUN pnpm --filter @tp/ingest exec tsx -e "import('@tp/core').then((m) => m.warmUpEmbeddings())"

# The API with production dependencies only (@tp/core is bundled into dist).
RUN pnpm --filter @tp/api deploy --prod /out
# Trim what the server never loads: ONNX Runtime binaries for other platforms,
# the browser runtime (onnxruntime-web), and sharp's musl build (this image uses glibc).
RUN cd /out/node_modules/.pnpm \
 && arch=$(node -p process.arch) \
 && ort=$(echo onnxruntime-node@*/node_modules/onnxruntime-node/bin/napi-v*) \
 && rm -rf $ort/win32 $ort/darwin $(ls -d $ort/linux/* | grep -v "/$arch$") \
 && rm -rf onnxruntime-web@* @img+sharp-*musl*

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production APP_ROOT=/app WEB_DIST=/app/apps/web/dist TRUST_PROXY=true PORT=8787
COPY --from=build /out /app/apps/api
COPY --from=build /app/apps/web/dist /app/apps/web/dist
COPY --from=build /app/data/cache/models /app/data/cache/models
USER node
EXPOSE 8787
CMD ["node", "apps/api/dist/server.js"]
