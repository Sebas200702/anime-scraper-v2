# anime-scraper-v2 — worker de ingesta (Modo B) + status server.
#
# No sirve la app: escribe en la Postgres de anidev. El contenedor queda vivo
# con `src/server.ts` (health/stats) y los schedules de Dokploy lanzan
# `incremental` por `docker exec`.

# wireproxy (WireGuard en espacio de usuario) para sacar el tráfico de los
# proveedores por Cloudflare WARP; binario fijado y verificado por checksum.
FROM alpine:3.20 AS wireproxy
ARG TARGETARCH=amd64
ARG WIREPROXY_VERSION=v1.1.3
RUN apk add --no-cache curl \
 && case "$TARGETARCH" in \
      amd64) SHA=e88c1d090740373fc606c1bafd81d9a5eadc642cce5667616e20e9d7a444f51c ;; \
      arm64) SHA=370e00bd2167960d1ecd1c3c1439715bbaa94a0a110a2040468670c9af6021b6 ;; \
      *) echo "unsupported arch $TARGETARCH" >&2; exit 1 ;; \
    esac \
 && curl -fsSL -o /tmp/wireproxy.tar.gz \
      "https://github.com/pufferffish/wireproxy/releases/download/${WIREPROXY_VERSION}/wireproxy_linux_${TARGETARCH}.tar.gz" \
 && echo "${SHA}  /tmp/wireproxy.tar.gz" | sha256sum -c - \
 && tar -xzf /tmp/wireproxy.tar.gz -C /usr/local/bin wireproxy

FROM oven/bun:1.4.2 AS build
WORKDIR /app

# Dependencias primero: la capa se reutiliza si no cambia el lockfile.
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY drizzle ./drizzle
RUN bun run build

FROM oven/bun:1.4.2
WORKDIR /app
ENV NODE_ENV=production
ENV TZ=UTC
ENV PORT=3000

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

COPY --from=wireproxy /usr/local/bin/wireproxy /usr/local/bin/wireproxy
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY scripts/ingest-schema.sql ./scripts/ingest-schema.sql
COPY scripts/docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=30s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["bun", "dist/src/server.js"]
