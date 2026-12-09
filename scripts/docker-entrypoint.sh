#!/bin/sh
# Arranque del contenedor: aplica el DDL idempotente de `ingest.*` (y de las
# tablas miruro_*), opcionalmente levanta un proxy WARP y ejecuta el comando (el
# status server). Los schedules de Dokploy corren después por `docker exec`.
set -e

echo "→ aplicando schema ingest.* (idempotente)"
bun dist/src/scripts/ingestSchema.js

# Miruro y JKAnime están detrás de Cloudflare, que devuelve 403 a las IPs de
# datacenter. Con WARP_WIREGUARD_CONF_B64 (el `wgcf-profile.conf` en base64) se
# levanta `wireproxy` (WireGuard en espacio de usuario, sin privilegios) y solo
# el tráfico de los proveedores sale por él (PROVIDER_PROXY_URL).
if [ -n "${WARP_WIREGUARD_CONF_B64:-}" ]; then
  echo "→ iniciando wireproxy (WARP)"
  (umask 077; printf '%s' "$WARP_WIREGUARD_CONF_B64" | base64 -d > /tmp/wireproxy.conf)
  printf '\n[http]\nBindAddress = 127.0.0.1:1081\n' >> /tmp/wireproxy.conf
  wireproxy -c /tmp/wireproxy.conf > /tmp/wireproxy.log 2>&1 &
  export PROVIDER_PROXY_URL="${PROVIDER_PROXY_URL:-http://127.0.0.1:1081}"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    bun -e "await Bun.connect({hostname:'127.0.0.1',port:1081,socket:{open(s){s.end()},data(){}}})" \
      >/dev/null 2>&1 && break
    sleep 1
  done
fi

echo "→ arrancando: $@"
exec "$@"
