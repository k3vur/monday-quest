#!/bin/sh
# Run the cf CLI against this repo inside a Node container (no host Node needed).
#
# Auth (pick one):
#   - Headless, recommended: export CLOUDFLARE_API_TOKEN=<token> (and
#     optionally CLOUDFLARE_ACCOUNT_ID=<account id>) before calling this
#     script; both are forwarded into the container. Create the token at
#     dash.cloudflare.com -> My Profile -> API Tokens -> "Edit Cloudflare
#     Workers" template (covers Workers, D1, R2).
#   - Interactive OAuth: `./scripts/cf.sh auth login` (or --no-browser in a
#     headless shell; run `cf whoami` to check).
#
# cf has no project config file: ops commands take explicit identifiers —
# worker name `--worker mondayquest` and the D1 database uuid from
# wrangler.jsonc. Deploys use the prebuilt Build Output from
# scripts/bos-from-nitro.mjs (`.cloudflare/output/v1`); production secrets are
# supplied by CI via `--secrets-file` from GitHub Actions secrets (see
# docs/CF-DEPLOY.md).
#
# Examples:
#   ./scripts/cf.sh d1 migrations apply e97fe23d-a862-4e25-9889-af02e39229af --dir drizzle
#   printf '%s' "$SECRET" | ./scripts/cf.sh workers secrets update SESSION_SECRET --worker mondayquest
#   ./scripts/cf.sh deploy --prebuilt --dry-run
#   ./scripts/cf.sh dev                 # delegates to the framework dev server
#   ./scripts/cf.sh observability tail --worker mondayquest
#
# Note: package.json runs cf through this wrapper only via ./scripts/node.sh
# (e.g. `./scripts/node.sh pnpm deploy:workers`); the d1/deploy paths call cf
# directly inside the container. wrangler remains installed for `wrangler dev`
# (the local workers runtime) and bulk D1 imports.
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
[ -n "$CLOUDFLARE_API_TOKEN" ] && TOKEN_ENV="$TOKEN_ENV -e CLOUDFLARE_API_TOKEN=$CLOUDFLARE_API_TOKEN"
[ -n "$CLOUDFLARE_ACCOUNT_ID" ] && TOKEN_ENV="$TOKEN_ENV -e CLOUDFLARE_ACCOUNT_ID=$CLOUDFLARE_ACCOUNT_ID"

exec docker run --rm -i \
  -v "$REPO_DIR":/app \
  -v "$REPO_DIR/node_modules":/app/node_modules \
  -v /etc/ssl/certs:/etc/ssl/certs:ro \
  $PORTS $TOKEN_ENV \
  -w /app node:22-slim \
  bash -lc 'corepack enable >/dev/null 2>&1; corepack prepare pnpm@12.31.0 --activate >/dev/null 2>&1; exec pnpm exec cf "$@"' cf "$@"
