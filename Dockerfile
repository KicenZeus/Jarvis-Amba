# ==============================================================================
# Stage 1: Build Web Dashboard (React 19 + Vite)
# ==============================================================================
FROM node:22-bookworm-slim AS web-builder

WORKDIR /build/web

COPY web/package*.json ./
RUN npm ci

COPY web/ ./

# Vite membutuhkan variabel VITE_* saat build time
ARG VITE_API_BASE_URL=/api/v1
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY

ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY

RUN npm run build

# ==============================================================================
# Stage 2: Runtime Backend (Discord Bot + Express 5 API + Static Web SPA)
# ==============================================================================
FROM node:22-bookworm-slim

# Install dependencies sistem (ffmpeg untuk audio streaming, python3 + venv DS, curl untuk yt-dlp)
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    ca-certificates \
    tzdata \
    python3 \
    python3-venv \
    python3-pip \
    curl \
    && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
    && chmod a+rx /usr/local/bin/yt-dlp \
    && rm -rf /var/lib/apt/lists/*

ENV TZ=Asia/Jakarta

# Setup isolated Python Data Science & AI virtualenv
COPY discord-bot/python_worker/requirements.txt /tmp/ds-requirements.txt
RUN python3 -m venv /opt/venv \
    && /opt/venv/bin/pip install --no-cache-dir -r /tmp/ds-requirements.txt \
    && rm -f /tmp/ds-requirements.txt

ENV PATH="/opt/venv/bin:$PATH"
ENV PYTHON_BIN="/opt/venv/bin/python3"

WORKDIR /app

# Salin package.json backend dan install dependency produksi
COPY discord-bot/package*.json ./
RUN npm install --omit=dev

# Salin source code backend
COPY discord-bot/ ./

# Salin hasil build Web Dashboard ke ./web/dist (disajikan oleh Express 5 di app.js)
COPY --from=web-builder /build/web/dist ./web/dist

# Buat folder temp_audio dan workspaces jika belum ada
RUN mkdir -p temp_audio workspaces

EXPOSE 5001

CMD ["node", "bot.js"]
