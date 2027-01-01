#!/bin/sh
# Builds the browser image from the pinned engine's own image folder, starts one place that stands ready, and plays a
# test page's H.264 video through it into a recording. What runs: Docker, ffmpeg, uv, and server/ with its locked
# environment. Used by CI and by the release. Usage: deploy/browser-check.sh [image-tag]
set -eu
IMAGE=${1:-dezent-browser:local}
here=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
created_env=0
[ -f "$here/.env" ] || { touch "$here/.env"; created_env=1; }  # compose reads it for the services it does not start
page=""
cleanup() {
  cd "$here"
  POSTGRES_PASSWORD=unused BROWSER_DIR="$work/places" BROWSER_IMAGE="$IMAGE" docker compose -p dezent-browser-check \
    -f compose.yaml -f compose.browser.yaml -f deploy/browser-host.yaml down -v >/dev/null 2>&1 || true
  [ -n "$page" ] && docker rm -f "$page" >/dev/null 2>&1 || true
  [ "$created_env" = 1 ] && rm -f "$here/.env"
  rm -rf "$work"
}
trap cleanup EXIT

cd "$here/server"
uv sync --locked >/dev/null
engine=$(uv run python -c 'import os, keystone.computer as c; print(os.path.join(os.path.dirname(c.__file__), "image"))')
docker build -q -t "$IMAGE" "$engine" >/dev/null

mkdir -p "$work/places/1/browser" "$work/places/1/net" "$work/places/1/commands" "$work/site"
chmod -R 777 "$work/places"
cp "$here/deploy/browser-check/watch.html" "$work/site/"
ffmpeg -nostdin -hide_banner -loglevel error -y -f lavfi -i testsrc2=size=640x360:rate=25 \
  -f lavfi -i "sine=frequency=440:sample_rate=48000" -t 20 -c:v libx264 -preset veryfast -pix_fmt yuv420p \
  -profile:v baseline -c:a aac -b:a 96k -ac 1 -movflags +faststart "$work/site/clip.mp4"

page=$(docker run -d -v "$work/site:/site:ro" -v "$here/deploy/browser-check/server.py:/srv/server.py:ro" \
  python:3.12-slim python -I /srv/server.py)
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$page")

cd "$here"
POSTGRES_PASSWORD=unused BROWSER_DIR="$work/places" BROWSER_IMAGE="$IMAGE" docker compose -p dezent-browser-check \
  -f compose.yaml -f compose.browser.yaml -f deploy/browser-host.yaml up -d --no-deps browser-1 commands-1

cd "$here/server"
DEZENT_BROWSER_LIVE=1 DEZENT_BROWSER_FOLDER="$work/places" DEZENT_BROWSER_LIVE_PAGE="http://$ip/watch.html" \
  DEZENT_BROWSER_NETWORKS="$ip/32" uv run pytest -q tests/test_browser_live.py
