# ---- Build stage: compile TypeScript ----
FROM node:20-bookworm AS builder
WORKDIR /app

COPY package.json package-lock.json ./
COPY patches ./patches
RUN npm ci

COPY prisma ./prisma
COPY prisma.config.ts ./
COPY tsconfig.json ./
COPY src ./src

# prisma.config.ts reads env("DATABASE_URL"), which throws if the variable is
# missing. `prisma generate` never connects to the DB, so a placeholder is
# enough. It is set inline for this one command only, so nothing is baked
# into the image.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" npx prisma generate
RUN npm run build

# ---- MediaMTX: Linux build of the SAME program as mediamtx.exe ----
# MediaMTX still runs (inside this container, started by supervisord, using
# /app/mediamtx.yml). Only the Windows .exe file is not needed here, because
# this is the Linux build. The .exe is excluded via .dockerignore.
# Version is pinned so a rebuild never silently pulls a different release.
FROM bluenviron/mediamtx:1.18.1 AS mediamtx-src

# ---- Final stage: everything combined ----
FROM node:20-bookworm
WORKDIR /app

# ffmpeg (used by your RTSP/download strategies) + redis-server + supervisor
# redis-server here is PLAIN Redis, not redis-stack's extra modules
# (RedisJSON/RediSearch) — your code only uses standard commands via
# BullMQ and basic caching, nothing that needs those modules.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    redis-server \
    supervisor \
    && rm -rf /var/lib/apt/lists/*

# MediaMTX binary, copied from its own official image
COPY --from=mediamtx-src /mediamtx /usr/local/bin/mediamtx

ENV NODE_ENV=production

# Backend runtime deps + compiled output
COPY package.json package-lock.json ./
COPY patches ./patches
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY licenses ./licenses

# Needed at runtime: `prisma migrate deploy` in entrypoint.sh reads the
# database URL from this file. DATABASE_URL itself comes from --env-file.
COPY prisma.config.ts ./

# Your existing MediaMTX config
COPY mediamtx.yml /app/mediamtx.yml

# Supervisor config + entrypoint
COPY supervisord.conf /etc/supervisor/conf.d/supervisord.conf
COPY entrypoint.sh /entrypoint.sh
RUN chmod +x /entrypoint.sh

# Non-root user for defense-in-depth. Redis/MediaMTX/supervisord still
# start as root, but this is available if you later want to tighten
# further — e.g. running the Node process under this user via
# supervisord's `user=appuser` directive.
RUN groupadd -r appuser && useradd -r -g appuser appuser \
    && chown -R appuser:appuser /app

# 3000  backend API + Socket.io
# 8554  RTSP        1935 RTMP
# 8888  HLS         8889 WebRTC signalling (WHEP)
# 8189  WebRTC media (UDP + TCP) — must be published for browsers on other machines
# 9997  MediaMTX API
# (Redis on 6379 is internal to the container and is not published)
EXPOSE 3000 8554 1935 8888 8889 8189/udp 8189/tcp 9997

# Confirms the Node process is responding, not just that supervisord
# (PID 1) is alive. Uses the existing GET /health route in server.ts.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD wget -q -O- http://localhost:3000/health || exit 1

ENTRYPOINT ["/entrypoint.sh"]