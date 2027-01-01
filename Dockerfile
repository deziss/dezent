# The whole of Dezent in one image: the web app, the server and the studio it starts with.
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY web/ ./
RUN npm run build

FROM python:3.13-slim AS server
# git: the keystone packages come from a commit of our fork
RUN apt-get update && apt-get install -y --no-install-recommends git && rm -rf /var/lib/apt/lists/*
COPY --from=ghcr.io/astral-sh/uv:0.14.0 /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_PYTHON_DOWNLOADS=never
WORKDIR /app/server
COPY server/pyproject.toml server/uv.lock ./
RUN uv sync --locked --no-dev --no-install-project
COPY server/src ./src
RUN uv sync --locked --no-dev --no-editable

FROM python:3.13-slim
# ffmpeg and ffprobe: the library reads pictures, frames and sound with them
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
LABEL org.opencontainers.image.source=https://github.com/deziss/dezent org.opencontainers.image.licenses=AGPL-3.0-or-later
RUN useradd --uid 10001 --create-home dezent
WORKDIR /app
COPY --from=server /app/server/.venv ./server/.venv
COPY --from=web /web/dist/app ./web
COPY studio ./studio
COPY LICENSE NOTICE ./
# the files of agents and people; a new volume takes over the owner it has here
RUN install -d -o dezent -g dezent studio/var
ENV PATH=/app/server/.venv/bin:$PATH PYTHONUNBUFFERED=1 \
    DEZENT_HOST=0.0.0.0 DEZENT_PORT=7400 DEZENT_STUDIO=/app/studio DEZENT_WEB=/app/web
USER dezent
EXPOSE 7400
VOLUME /app/studio/var
HEALTHCHECK --interval=15s --timeout=5s --start-period=60s --start-interval=2s CMD \
    ["python", "-c", "import urllib.request; urllib.request.urlopen('http://localhost:7400/api/ready', timeout=4)"]
CMD ["dezent"]
