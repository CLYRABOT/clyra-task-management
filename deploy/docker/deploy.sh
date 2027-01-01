#!/usr/bin/env bash
# Updates this server to a commit of main: deploy.sh <clyra folder> <commit> [rust image]
# The rust image (ghcr.io/<owner>/clyra-rust) is the one CI published for the commit; without it,
# or when it can't be pulled, the server builds Rust itself, which takes a while.
# Run by .github/workflows/deploy.yml over SSH. Its output is public there, so it must never print
# container logs or settings: those hold email addresses and reset links.
set -euo pipefail

compose() { docker compose -f deploy/docker/compose.yaml "$@"; }

# Everything runs from a function, so bash has read the whole script (it arrives on stdin) first.
main() {
  local path=${1:?folder} commit=${2:?commit} rust_image=${3:-}
  [[ $commit =~ ^[0-9a-f]{40}$ ]] || { echo "Not a full commit id: $commit"; exit 1; }
  cd "$path"
  [ -f deploy/docker/.env ] || { echo "deploy/docker/.env is missing"; exit 1; }
  exec 9> "$(git rev-parse --git-dir)/clyra-deploy.lock"
  flock -w 900 9 || { echo "Another deploy is still running"; exit 1; }

  echo "==> Getting the code"
  git fetch -q origin main
  git merge-base --is-ancestor "$commit" origin/main 2> /dev/null || { echo "$commit isn't on main"; exit 1; }
  # Fast-forward only: a change made by hand on the server stops the deploy, and isn't lost.
  git merge -q --ff-only "$commit"
  # The settings page shows this, and the check below compares it.
  CLYRA_VERSION=$(git rev-parse --short=12 HEAD)
  export CLYRA_VERSION

  echo "==> Building $CLYRA_VERSION (the site keeps running)"
  if [ -n "$rust_image" ] && docker pull -q "$rust_image:$CLYRA_VERSION" > /dev/null 2>&1; then
    export CLYRA_RUST_IMAGE=$rust_image
    compose build -q frontend backend
  else
    [ -z "$rust_image" ] || echo "Couldn't pull $rust_image:$CLYRA_VERSION, so Rust is built here"
    compose build -q
  fi

  if [ -n "$(compose ps -q --status running postgres)" ]; then
    echo "==> Backing up the database"
    local backups=${CLYRA_BACKUP_DIR:-$HOME/clyra-backups} file
    file=$backups/$(date +%Y%m%d-%H%M%S).dump
    mkdir -p "$backups" && chmod 700 "$backups"
    compose exec -T postgres pg_dump -U clyra -Fc clyra < /dev/null > "$file.part"
    mv "$file.part" "$file"
    find "$backups" -maxdepth 1 -name '*.dump' | sort -r | tail -n +8 | xargs -r rm --
  fi

  echo "==> Starting"
  if ! compose up -d --wait --wait-timeout 180 > /dev/null 2>&1; then
    failed "The new version didn't start"
  fi
  local address answer=""
  address=$(compose port frontend 80)
  for _ in $(seq 30); do
    answer=$(curl -fsS -m 5 "http://$address/healthz" 2> /dev/null || true)
    if [[ $answer == *"\"$CLYRA_VERSION\""* ]] && curl -fsS -m 5 -o /dev/null "http://$address/readyz"; then
      docker image prune -f --filter label=com.docker.compose.project="$(project)" > /dev/null
      # The Rust image is tagged per commit, so earlier ones never dangle: drop them here.
      docker images --format '{{.Repository}}:{{.Tag}}' "${CLYRA_RUST_IMAGE:-clyra-rust}" \
        | grep -v ":$CLYRA_VERSION$" | xargs -r docker rmi > /dev/null 2>&1 || true
      echo "==> Running $CLYRA_VERSION"
      return
    fi
    sleep 2
  done
  failed "The new version isn't answering"
}

project() { compose config --format json | sed -n 's/^  "name": "\(.*\)",$/\1/p'; }

failed() {
  echo "$1. On the server, look at:"
  echo "  docker compose -f deploy/docker/compose.yaml logs --tail 100 backend"
  exit 1
}

main "$@"
