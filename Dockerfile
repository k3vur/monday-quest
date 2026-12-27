# syntax=docker/dockerfile:1

# ---------------------------------------------------------------------------
# Builder: install deps (native prebuilds included) and run `pnpm build`.
# ---------------------------------------------------------------------------
FROM node:22-slim AS build
WORKDIR /app

# No packageManager field in package.json, so pin pnpm explicitly.
# Verified against this exact lockfile:
#  - pnpm 10 rejects it (ERR_PNPM_LOCKFILE_CONFIG_MISMATCH: the lockfile's
#    top-level `patchedDependencies` stores a content hash, a pnpm >=11 format).
#  - pnpm 11 runs node-gyp on better-sqlite3 (fails on slim, no python3/g++),
#    ignoring its bundled prebuilds/.
#  - pnpm 12.31.0 (the version that produced the working host install) uses the
#    bundled prebuilds and needs no toolchain.
RUN corepack enable && corepack prepare pnpm@12.31.0 --activate

# Install manifests first for layer caching. `patches/` and `pnpm-workspace.yaml`
# must be present BEFORE install: the drizzle-orm@0.45.4 patch is wired via
# patchedDependencies and the build fails without it.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY patches ./patches
RUN --mount=type=cache,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile

# Remaining source needed to build. (There is no root public/ dir.)
COPY src ./src
COPY vite.config.ts tsconfig.json tsr.config.json ./

RUN pnpm build

# ---------------------------------------------------------------------------
# Runtime: only the self-contained .output bundle + Node 22 + the on-disk
# drizzle/ migrations (migrationsFolder() reads them from disk at runtime).
# Same base image as the builder so the glibc ABI of the native prebuilds matches.
# ---------------------------------------------------------------------------
FROM node:22-slim AS runtime
ENV NODE_ENV=production \
    DATA_DIR=/data \
    PORT=3000
WORKDIR /app

# /data holds app.db + media/ (the named-volume target). The `node` user
# (uid 1000) already exists in the node images.
RUN mkdir -p /data && chown node:node /data

# Nitro bundles all runtime externals (better-sqlite3, sharp, @img, detect-libc,
# semver) as real directories under .output/server/node_modules — no prod install.
COPY --from=build --chown=node:node /app/.output ./.output
COPY --chown=node:node drizzle ./drizzle

USER node
VOLUME /data
EXPOSE 3000

# slim has no curl/wget; Node's global fetch doubles as the health probe.
# `/` 307-redirects to /join when signed out; fetch follows it, so a 2xx from
# /join (or any 2xx) means healthy.
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# getDb() auto-runs pending migrations on first access — no migrate step.
# Run the built server directly; pnpm start's --env-file-if-exists is irrelevant
# in a container (env comes from `docker run -e` / compose).
ENTRYPOINT ["node", ".output/server/index.mjs"]
