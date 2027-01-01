#!/usr/bin/env bash
set -euo pipefail
: "${IMAGE:?provide an immutable image digest}"
: "${RELEASE_DIR:?private path on release host}"
: "${RELEASE_ID:?provide source commit}"
: "${COMPOSE_PROJECT_NAME:?select staging or examination}"
mkdir -p "$RELEASE_DIR"
cp "$RELEASE_DIR/.env" .env
previous=$(cat "$RELEASE_DIR/active-image" 2>/dev/null || true)
previous_id=$(cat "$RELEASE_DIR/active-revision" 2>/dev/null || true)
base="http://127.0.0.1:${EDGE_PORT:-8080}"
launch() {
  IMAGE="$1" RELEASE_ID="$2" docker compose pull --ignore-buildable || return 1
  IMAGE="$1" RELEASE_ID="$2" docker compose up -d --no-build --force-recreate migrate || return 1
  IMAGE="$1" RELEASE_ID="$2" docker compose up -d --no-build --wait --wait-timeout 180 || return 1
  curl -fsS --retry 5 --retry-connrefused "$base/health" | node -e "let s='';process.stdin.on('data',c=>s+=c);process.stdin.on('end',()=>{let v=JSON.parse(s);if(v.release!==process.argv[1]||v.storage!=='postgresql')process.exit(1);console.log(v)})" "$2" || return 1
  BASE_URL="$base" node --env-file=.env scripts/preferred.cjs "release-$(date +%s)" 1 0 || return 1
}
docker pull "$IMAGE"
if launch "$IMAGE" "$RELEASE_ID"; then
  printf '%s\n' "$IMAGE" > "$RELEASE_DIR/active-image"
  printf '%s\n' "$RELEASE_ID" > "$RELEASE_DIR/active-revision"
  printf '%s %s %s success\n' "$(date -u +%FT%TZ)" "$RELEASE_ID" "$IMAGE" >> "$RELEASE_DIR/release-log"
else
  if [ -n "$previous" ]; then
    docker pull "$previous"
    launch "$previous" "$previous_id"
    printf '%s rollback %s %s\n' "$(date -u +%FT%TZ)" "$previous_id" "$previous" >> "$RELEASE_DIR/release-log"
  fi
  exit 1
fi
