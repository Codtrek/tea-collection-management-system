#!/usr/bin/env bash
# Usage: preview-up.sh <port> <image>
# stdin: line 1 = DATABASE_URL, line 2 = JWT_SECRET
set -euo pipefail
PORT=${1:?port required}; IMAGE=${2:?image required}
[[ "$PORT" =~ ^[0-9]+$ ]] || { echo "bad port" >&2; exit 1; }
DOMAIN=harboost.duckdns.org
# dev's preview always has its own place; at most this many OTHER branches run beside it, and
# those are started by hand only (preview.yml)
MAX_OTHER=1
# database connections each backend may hold (DB_POOL_SIZE); the server allows 30 in all
DEV_POOL=5
OTHER_POOL=3
NAME=tea-preview-$PORT
INTERNAL=$((PORT + 10000))
IFS= read -r DATABASE_URL
IFS= read -r JWT_SECRET
export DATABASE_URL JWT_SECRET

REDIS_NAME=harboost-preview-redis
export REDIS_URL="redis://${REDIS_NAME}:6379"

# Rate limiting requires Redis. Keep it private to the Docker network and
# verify readiness before replacing the currently running preview.
docker image inspect "$IMAGE" >/dev/null
docker network inspect harboost-db-net >/dev/null
if docker container inspect "$REDIS_NAME" >/dev/null 2>&1; then
  docker start "$REDIS_NAME" >/dev/null
else
  docker run -d --name "$REDIS_NAME" --restart unless-stopped \
    --network harboost-db-net --memory 64m --memory-swap 64m \
    --log-opt max-size=10m --log-opt max-file=3 \
    redis:7-alpine redis-server --save '' --appendonly no \
    --maxmemory 32mb --maxmemory-policy noeviction >/dev/null
fi
REDIS_READY=false
for attempt in {1..15}; do
  if [ "$(docker exec "$REDIS_NAME" redis-cli ping 2>/dev/null)" = PONG ]; then
    REDIS_READY=true
    break
  fi
  sleep 1
done
if [ "$REDIS_READY" != true ]; then
  echo "Preview Redis did not become ready; leaving the current preview running." >&2
  exit 1
fi

# dev's port, if dev ever had a preview (lookup only)
DEV_PORT=$(/opt/preview/port-of.sh dev)
if [ "$PORT" = "$DEV_PORT" ]; then
  POOL=$DEV_POOL
else
  POOL=$OTHER_POOL
  # another branch, and not running yet: if the other-branch places are full, remove the oldest
  # other-branch preview. dev's preview is never removed here.
  others() {
    docker ps --filter 'name=^tea-preview-' --format '{{.CreatedAt}}|{{.Names}}' \
      | grep -v "|tea-preview-${DEV_PORT:-none}\$" || true
  }
  if ! docker ps -q --filter "name=^${NAME}\$" | grep -q .; then
    while [ "$(others | wc -l)" -ge "$MAX_OTHER" ]; do
      OLDEST=$(others | sort | head -1 | cut -d'|' -f2)
      /opt/preview/preview-down.sh "${OLDEST#tea-preview-}"
    done
  fi
fi

docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --restart unless-stopped \
  --network harboost-db-net \
  --memory 256m --memory-swap 512m \
  -p 127.0.0.1:${INTERNAL}:3000 \
  -e NODE_ENV=production -e NODE_OPTIONS=--max-old-space-size=160 \
  -e PORT=3000 -e CORS_ORIGIN="https://${DOMAIN}:${PORT}" \
  -e DB_POOL_SIZE="$POOL" \
  -e DATABASE_URL -e JWT_SECRET -e REDIS_URL \
  "$IMAGE" >/dev/null

cat > /etc/nginx/previews.d/${PORT}.conf <<NGINX
server {
  listen ${PORT} ssl;
  server_name ${DOMAIN};
  ssl_certificate     /etc/letsencrypt/live/${DOMAIN}/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/${DOMAIN}/privkey.pem;
  root /srv/previews/${PORT};
  index index.html;
  client_max_body_size 20m;
  location /api/ {
    proxy_pass http://127.0.0.1:${INTERNAL}/;
    proxy_set_header Host \$host;
    proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto \$scheme;
  }
  location / { try_files \$uri /index.html; }
}
NGINX
sudo nginx -t && sudo systemctl reload nginx
echo "preview up: https://${DOMAIN}:${PORT}"
