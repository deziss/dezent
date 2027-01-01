#!/usr/bin/env bash
# Dezent and its browsers as a team runs them (compose.yaml with compose.browser.yaml): a person takes the browser in
# hand, and a test page's video is played, recorded and put into the library. Needs the images dezent:smoke
# (deploy/smoke.sh) and the one of deploy/browser-check.sh, and ffmpeg. Usage: deploy/browser-smoke.sh [browser-image]
set -euo pipefail
cd "$(dirname "$0")/.."
browser=${1:-dezent-browser:local}
work=$(mktemp -d)
at=http://localhost:7400
cat > "$work/env" <<EOF
DEZENT_URL=$at
DEZENT_SECRET_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 24)
DEZENT_MODEL_BASE_URL=http://host.docker.internal:6130/v1
DEZENT_MODEL=none
DEZENT_MODEL_API_KEY=none
DEZENT_BROWSER=ready
DEZENT_BROWSER_NETWORKS=172.31.250.0/24
EOF
mkdir "$work/site" && cp deploy/browser-check/watch.html "$work/site/"
ffmpeg -nostdin -hide_banner -loglevel error -f lavfi -i testsrc2=size=640x360:rate=25 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 12 -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -c:a aac -ac 1 -movflags +faststart "$work/site/clip.mp4"
chmod -R a+rX "$work/site" && chmod a+x "$work"
cat > "$work/only.yaml" <<EOF
services:
  dezent: {image: "dezent:smoke", build: !reset null, env_file: !override ["$work/env"], extra_hosts: ["videos.example.org:172.31.250.10"]}
  browser-1: {image: "$browser", pull_policy: never}
  commands-1: {image: "$browser", pull_policy: never}
  browser-2: {image: "$browser", pull_policy: never}
  commands-2: {image: "$browser", pull_policy: never}
  page:
    image: python:3.12-slim
    command: [python, -I, /srv/server.py]
    volumes: ["$work/site:/site:ro", "./deploy/browser-check/server.py:/srv/server.py:ro"]
    networks: {page: {ipv4_address: 172.31.250.10}}
networks:
  page: {ipam: {config: [{subnet: 172.31.250.0/24}]}}
EOF
all=(docker compose -p dezent-browser-smoke --project-directory . --env-file "$work/env" -f compose.yaml
     -f compose.local.yaml -f compose.browser.yaml -f "$work/only.yaml")
end() {
  code=$?
  [ $code = 0 ] || "${all[@]}" logs --tail 60 dezent page || true
  "${all[@]}" down -v --timeout 5 || true
  rm -rf "$work"
}
trap end EXIT
ask() {   # ask METHOD PATH [JSON]
  curl -sS --fail-with-body --max-time 90 -X "$1" -H "Origin: $at" -H 'Content-Type: application/json' ${3:+-d "$3"} "$at/api$2"
}
"${all[@]}" up -d --wait --wait-timeout 120

echo "== a person takes the browser in hand, sees it, and gives it back"
ask POST /computer/hand '{"to": "person", "show": "http://videos.example.org/watch.html"}' | grep -q '"hand": *"person"'
ask GET /computer/screen > "$work/screen.jpg"
[ "$(head -c 2 "$work/screen.jpg" | od -An -tx1 | tr -d ' ')" = ffd8 ]
ask POST /computer/hand '{"to": "agent"}' | grep -q '"hand": *"agent"'

echo "== a video is played, recorded and put into the library"
ask POST /watch/sites '{"site": "videos.example.org"}' > /dev/null
ask POST /watch '{"urls": ["http://videos.example.org/watch.html"], "minutes": 1, "keep": true}' > /dev/null
for _ in $(seq 60); do
  # there is no model here, so it is not read: what counts is that the library has it
  ask GET /library/items > "$work/items.json"
  if jq -e '.items[0].seconds >= 9' "$work/items.json" > /dev/null; then echo "it is there"; exit 0; fi
  sleep 2
done
ask GET /watch; cat "$work/items.json"
echo "the video did not come into the library"; exit 1
