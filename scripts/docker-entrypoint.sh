#!/bin/sh
# Arranque del contenedor: aplica el DDL idempotente de `ingest.*` (y de las
# tablas miruro_*) y ejecuta el comando (el status server, que levanta y vigila
# el túnel WARP: `src/libs/egress`). Los schedules de Dokploy corren después por
# `docker exec`.
set -e

echo "→ aplicando schema ingest.* (idempotente)"
bun dist/src/scripts/ingestSchema.js

echo "→ arrancando: $@"
exec "$@"
