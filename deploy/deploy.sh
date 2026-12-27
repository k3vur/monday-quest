#!/usr/bin/env bash
# Production deploy for games-backlog.
#
#   ./deploy/deploy.sh                 build a version-tagged image from this
#                                      repo and roll it out (waits for healthy)
#   ./deploy/deploy.sh rollback TAG    re-run a previously deployed image tag
#   ./deploy/deploy.sh status          service + kept image tags
#
# Keeps the last KEEP image tags (default 5) for rollback; KEEP=0 disables
# pruning. Dev/local runs use the root compose.yaml instead — this script and
# deploy/compose.prod.yaml are the production path.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE=games-backlog
COMPOSE_FILE="$REPO_ROOT/deploy/compose.prod.yaml"
ENV_FILE="$REPO_ROOT/deploy/.env"
KEEP="${KEEP:-5}"

compose() { docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "$@"; }

new_version() {
  if git -C "$REPO_ROOT" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
    git -C "$REPO_ROOT" describe --tags --always 2>/dev/null \
      || date -u +%Y%m%d-%H%M%S
  else
    date -u +%Y%m%d-%H%M%S
  fi
}

set_env_var() { # set_env_var KEY VALUE — upsert one KEY= line in deploy/.env
  local key="$1" value="$2"
  touch "$ENV_FILE"
  if grep -q "^${key}=" "$ENV_FILE"; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$ENV_FILE"
  else
    printf '%s=%s\n' "$key" "$value" >>"$ENV_FILE"
  fi
}

ensure_env_file() {
  if [[ ! -f "$ENV_FILE" ]]; then
    cp "$REPO_ROOT/deploy/env.example" "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    echo "Created deploy/.env from env.example." >&2
  fi
  if ! grep -q '^SESSION_SECRET=..*' "$ENV_FILE"; then
    echo "ERROR: SESSION_SECRET is empty in deploy/.env (min 16 chars)." >&2
    echo "Generate one with: openssl rand -hex 32" >&2
    exit 1
  fi
}

rollout() { # rollout TAG — set GB_VERSION and bring up, waiting for health
  local tag="$1"
  set_env_var GB_VERSION "$tag"
  compose up -d --wait
  echo
  echo "Deployed games-backlog:${tag}"
  echo "Logs:    docker compose -f deploy/compose.prod.yaml --env-file deploy/.env logs -f app"
}

prune_old_images() { # keep newest KEEP games-backlog:<tag> images (skip latest/dev)
  [[ "$KEEP" =~ ^[0-9]+$ ]] || return 0
  (( KEEP > 0 )) || return 0
  # `docker images` lists newest-created first; drop latest/dev/dangling rows.
  local old
  old="$(docker images --format '{{.Tag}}' "$IMAGE" \
    | grep -v -e '^latest$' -e '^dev$' -e '^<none>$' \
    | tail -n +$((KEEP + 1)) || true)"
  if [[ -n "${old// /}" ]]; then
    # shellcheck disable=SC2086
    docker rmi $old >/dev/null 2>&1 || true
    echo "Pruned old images: $(echo $old | tr '\n' ' ')"
  fi
}

case "${1:-deploy}" in
  deploy)
    if ! docker compose version >/dev/null 2>&1; then
      echo "ERROR: docker compose plugin not available." >&2
      exit 1
    fi
    ensure_env_file
    VERSION="$(new_version)"
    echo "Building ${IMAGE}:${VERSION} ..."
    docker build -t "${IMAGE}:${VERSION}" "$REPO_ROOT"
    echo "Built ${IMAGE}:${VERSION}"
    PREV="$(grep '^GB_VERSION=' "$ENV_FILE" | cut -d= -f2 || true)"
    rollout "$VERSION"
    prune_old_images
    if [[ -n "$PREV" && "$PREV" != "$VERSION" ]]; then
      echo "Rollback: ./deploy/deploy.sh rollback ${PREV}"
    fi
    ;;
  rollback)
    [[ -n "${2:-}" ]] || { echo "Usage: $0 rollback <tag>" >&2; exit 1; }
    docker image inspect "${IMAGE}:${2}" >/dev/null 2>&1 \
      || { echo "ERROR: ${IMAGE}:${2} does not exist locally." >&2; exit 1; }
    ensure_env_file
    rollout "$2"
    ;;
  status)
    compose ps
    echo
    echo "Kept image tags:"
    docker images --format '  {{.Tag}}  ({{.CreatedAt}})' "$IMAGE" | grep -v '<none>' || true
    ;;
  *)
    echo "Usage: $0 [deploy|rollback <tag>|status]" >&2
    exit 1
    ;;
esac
