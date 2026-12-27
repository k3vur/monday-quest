#!/bin/sh
# Run wrangler against this repo inside a Node container (no host Node needed).
#
# Auth (pick one):
#   - Headless, recommended: export CLOUDFLARE_API_TOKEN=<token> before calling
#     this script. Create it at dash.cloudflare.com -> My Profile -> API
#     Tokens -> "Edit Cloudflare Workers" template (covers Workers, D1, R2).
#   - Interactive OAuth: `./scripts/wrangler.sh login` (the container publishes
#     the callback port 8971; open the printed URL in your host browser).
#
# Examples:
#   ./scripts/wrangler.sh d1 create mondayquest
#   ./scripts/wrangler.sh d1 execute DB --remote --file=drizzle/0000_x.sql -y
#   echo "$SECRET" | ./scripts/wrangler.sh secret put SESSION_SECRET
#   ./scripts/wrangler.sh deploy
#   ./scripts/wrangler.sh dev            # local miniflare on http://localhost:8787
set -e

REPO_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)

PORTS=""
for arg in "$@"; do
  case "$arg" in
    dev|login) PORTS="-p 8787:8787 -p 8971:8971" ;;
  esac
done
[ -n "$PORTS" ] || PORTS="-p 8787:8787"

TOKEN_ENV=""
if [ -n "$CLOUDFLARE_API_TOKEN" ]; then
  TOKEN_ENV="-e CLOUDFLARE_API_TOKEN=$CLOUDFLARE_API_TOKEN"
fi

exec docker run --rm -i \
  -v "$REPO_DIR":/app \
  -v "$REPO_DIR/node_modules":/app/node_modules \
  -v /etc/ssl/certs:/etc/ssl/certs:ro \
  $PORTS $TOKEN_ENV \
  -w /app node:22-slim \
  bash -lc 'corepack enable >/dev/null 2>&1; corepack prepare pnpm@12.31.0 --activate >/dev/null 2>&1; exec pnpm exec wrangler "$@"' wrangler "$@"
