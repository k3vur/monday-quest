#!/bin/sh
# Run a pnpm/npm command in a Node 22 container (no host Node needed).
# Usage: ./scripts/node.sh <command...>   e.g.
#   ./scripts/node.sh pnpm deploy:workers
#   ./scripts/node.sh pnpm d1:migrate:remote
#   ./scripts/node.sh pnpm build
REPO_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
exec docker run --rm -i \
  -v "$REPO_DIR":/app \
  -v "$REPO_DIR/node_modules":/app/node_modules \
  -v /etc/ssl/certs:/etc/ssl/certs:ro \
  -e CLOUDFLARE_API_TOKEN="${CLOUDFLARE_API_TOKEN:-}" \
  -e CLOUDFLARE_ACCOUNT_ID="${CLOUDFLARE_ACCOUNT_ID:-}" \
  -p 8787:8787 \
  -w /app node:22-slim \
  bash -lc 'corepack enable >/dev/null 2>&1; corepack prepare pnpm@12.31.0 --activate >/dev/null 2>&1; exec "$@"' node "$@"
