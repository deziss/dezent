#!/usr/bin/env bash
# Builds the image and starts both ways of running it, each with a database of its own: for CI, or by hand.
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -t dezent:smoke .

env_file=$(mktemp)
only=$(mktemp --suffix=.yaml)   # the image that was just built, and settings that are nobody's
cat > "$env_file" <<EOF
DEZENT_URL=https://dezent.example.org
DEZENT_SECRET_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
DEZENT_ADMIN_EMAILS=admin@example.org
DEZENT_OIDC_ISSUER=https://id.example.org
DEZENT_OIDC_CLIENT_ID=smoke
DEZENT_OIDC_CLIENT_SECRET=smoke
DEZENT_MODEL_BASE_URL=http://host.docker.internal:6130/v1
DEZENT_MODEL=none
DEZENT_MODEL_API_KEY=none
EOF
cat > "$only" <<EOF
services: {dezent: {image: "dezent:smoke", build: !reset null, env_file: !override ["$env_file"]}}
EOF
team=(docker compose -p dezent-smoke --project-directory . --env-file "$env_file" -f compose.yaml -f "$only")
own=(docker compose -p dezent-smoke-local --project-directory . --env-file "$env_file" -f compose.yaml -f compose.local.yaml -f "$only")
end() {
  code=$?
  [ $code = 0 ] || { "${team[@]}" logs --tail 40; "${own[@]}" logs --tail 40; } || true
  "${team[@]}" down -v --timeout 5 || true
  "${own[@]}" down -v --timeout 5 || true
  rm -f "$env_file" "$only"
}
trap end EXIT
is() {   # is STATUS PATH
  got=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:7400$2")
  [ "$got" = "$1" ] || { echo "$2 answered $got, not $1"; exit 1; }
}

echo "== as a team runs it"
"${team[@]}" up -d --wait --wait-timeout 120
is 200 /
is 200 /auth/about
is 401 /api/me
[ "$("${team[@]}" exec -T dezent id -u)" = 10001 ]
"${team[@]}" exec -T dezent sh -c 'touch studio/var/.smoke && rm studio/var/.smoke'
"${team[@]}" down -v --timeout 5

echo "== on one's own machine, without a sign-in service"
"${own[@]}" up -d --wait --wait-timeout 120
is 200 /
is 200 /api/me
if ss -ltnH 'sport = :7400' | grep -v 127.0.0.1; then echo "it listens for more than this machine"; exit 1; fi
echo "both ways work"
