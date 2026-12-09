# toko-sidecar — self-contained Toko API server (Snozxyx/Toko).
#
# The `tatakai` video provider in the scraper calls this sidecar over HTTP
# (TOKO_API_URL, default http://127.0.0.1:8099). Build is pinned to a Toko
# release tag AND its exact commit: the clone fails fast if the tag ever moves.
# Pinned source of truth (verified 2026-12-09):
#   tag    toko-v4.5.11  (latest stable release, published 2026-11-14)
#   commit bc99281f5d1ef50fc212e51c1d91fe463b434e47
#
# v1 deliberately does NOT install a browser runtime. Toko loads
# puppeteer-real-browser lazily and degrades gracefully (solveChallenge
# returns null without a Chrome binary), so the plain-HTTP stream providers
# still resolve sources; Cloudflare-challenged providers return nothing.
# See docs/tatakai-source.md for the full limitation note.

ARG TOKO_TAG=toko-v4.5.11
ARG TOKO_COMMIT=bc99281f5d1ef50fc212e51c1d91fe463b434e47

# ── Stage 1: build the Toko bundle + install API dependencies ────────────────

FROM node:24-alpine AS build
ARG TOKO_TAG
ARG TOKO_COMMIT
WORKDIR /src

RUN apk add --no-cache git

# Shallow clone of the pinned release tag, then assert the exact commit so a
# moved/reused tag name can never silently change what we build.
RUN git clone --depth 1 --branch "${TOKO_TAG}" \
      https://github.com/Snozxyx/Toko.git /src \
 && test "$(git rev-parse HEAD)" = "${TOKO_COMMIT}"

# Root lockfile exists (package-lock.json) → npm ci is reproducible.
RUN npm ci --no-audit --no-fund

# `build:api` = npm --prefix api install --omit=dev && npm run build
# (esbuild bundles src/index.ts → dist/bundle.js, CJS, deps inlined except
# node:* and puppeteer-real-browser) && copy the bundle to api/dist/bundle.js,
# where api/src/server.js looks for it first.
# api/ has NO lockfile, so its install cannot be --frozen; deps are pinned by
# the caret ranges in api/package.json (documented limitation, see README).
RUN npm run build:api

# ── Stage 2: runtime (non-root, API only) ────────────────────────────────────

FROM node:24-alpine
WORKDIR /app/api

ENV NODE_ENV=production
ENV PORT=8099
# Bundle resolution: api/src/server.js probes api/dist/bundle.js (copied in
# the build stage) before falling back to the repo-root dist/.
# One COPY per entry with explicit destinations: a multi-source COPY
# (file + directory) flattens the directory's contents into <dest> instead of
# keeping the src/ subpath — that is how server.js once landed at
# /app/api/server.js and the container crash-looped on
# "Cannot find module /app/api/src/server.js".
COPY --from=build /src/api/package.json /app/api/package.json
COPY --from=build /src/api/src/ /app/api/src/
COPY --from=build /src/api/dist/ /app/api/dist/
COPY --from=build /src/api/node_modules/ /app/api/node_modules/

USER node

EXPOSE 8099

# Health endpoint baked into api/src/server.js (GET /api/v3/health).
HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8099)+'/api/v3/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# server.js binds TOKO_API_HOST || '0.0.0.0' and reads PORT (default 8099).
CMD ["node", "src/server.js"]
