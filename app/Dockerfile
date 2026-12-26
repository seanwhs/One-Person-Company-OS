# app/Dockerfile — runs Lumen itself (the API + CLI container).
# The database is NOT in this image; it comes from docker-compose.yml.
# Multi-stage: the compiler toolchain lives only in the build stage, so the
# runtime image carries no TypeScript, no tsx and no devDependencies.

# ---------- stage 1: build ----------
FROM node:22-alpine AS build
WORKDIR /srv/app

# Install dependencies before copying source: Docker caches this layer, so a
# one-line code change never re-installs 144 packages.
COPY package.json ./
RUN npm install --no-audit --no-fund

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN npm run build

# ---------- stage 2: runtime ----------
FROM node:22-alpine AS runtime
WORKDIR /srv/app
ENV NODE_ENV=production

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY --from=build /srv/app/dist ./dist
# The SQL lives in the image so `lumen db migrate` works inside the container.
COPY drizzle ./drizzle
COPY db ./db

EXPOSE 3001

# The same question the compose healthcheck asks of Postgres, asked of Lumen:
# does /api/v1/health answer 2xx? node 22 has fetch built in, so no curl needed.
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/v1/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

USER node
CMD ["node", "dist/server.js"]
