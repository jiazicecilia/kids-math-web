#!/usr/bin/env bash

set -euo pipefail

BASE=/opt/cecespace/kids-math
CONTAINER=cecespace-kids-math-web
NETWORK=cecespace-wardrobe-live_wardrobe_net
IMAGE=caddy:2-alpine
MAX_ARCHIVE_BYTES=$((50 * 1024 * 1024))

exec 9>/run/lock/cecespace-kids-math-deploy.lock
if ! flock -n 9; then
  echo "Another kids-math deployment is already running." >&2
  exit 75
fi

incoming=$(mktemp -d "$BASE/.incoming.XXXXXX")
archive="$incoming/site.tar"
site="$incoming/site"

cleanup() {
  rm -rf "$incoming"
}
trap cleanup EXIT

cat > "$archive"
archive_size=$(stat -c %s "$archive")
if ((archive_size == 0 || archive_size > MAX_ARCHIVE_BYTES)); then
  echo "Deployment archive has an invalid size: $archive_size bytes." >&2
  exit 1
fi

tar -tf "$archive" > "$incoming/entries.txt"
if grep -Eq '(^/|(^|/)\.\.(/|$))' "$incoming/entries.txt"; then
  echo "Deployment archive contains an unsafe path." >&2
  exit 1
fi

if tar -tvf "$archive" | awk '$1 ~ /^[lh]/ { found=1 } END { exit !found }'; then
  echo "Deployment archive must not contain links." >&2
  exit 1
fi

mkdir "$site"
tar --extract --file "$archive" --directory "$site" --no-same-owner --no-same-permissions

while IFS= read -r path; do
  case "$path" in
    index.html|problem-generator.js|app-state.js|learning-analytics.js|adaptive-planner.js|RELEASE_COMMIT|DEPLOY_MANIFEST|assets/*.png)
      ;;
    *)
      echo "Unexpected deployment file: $path" >&2
      exit 1
      ;;
  esac
done < <(find "$site" -type f -printf '%P\n' | sort)

for required in \
  index.html \
  problem-generator.js \
  app-state.js \
  learning-analytics.js \
  adaptive-planner.js \
  RELEASE_COMMIT \
  DEPLOY_MANIFEST; do
  test -s "$site/$required" || {
    echo "Required deployment file is missing: $required" >&2
    exit 1
  }
done

commit=$(tr -d '\r\n' < "$site/RELEASE_COMMIT")
if [[ ! "$commit" =~ ^[0-9a-f]{40}$ ]]; then
  echo "RELEASE_COMMIT is invalid." >&2
  exit 1
fi

grep -q '<title>佐佐的100以内加减法</title>' "$site/index.html" || {
  echo "The expected site title was not found." >&2
  exit 1
}

manifest="$site/DEPLOY_MANIFEST"
if grep -Eq '(^/|(^|/)\.\.(/|$)|^$)' "$manifest"; then
  echo "DEPLOY_MANIFEST contains an unsafe path." >&2
  exit 1
fi

if ! cmp -s "$manifest" <(LC_ALL=C sort -u "$manifest"); then
  echo "DEPLOY_MANIFEST must be sorted and contain no duplicates." >&2
  exit 1
fi

for required in \
  index.html \
  problem-generator.js \
  app-state.js \
  learning-analytics.js \
  adaptive-planner.js \
  assets/hero-storybook-source.png; do
  grep -Fxq "$required" "$manifest" || {
    echo "Required production file is missing from DEPLOY_MANIFEST: $required" >&2
    exit 1
  }
done

candidate="$incoming/release"
mkdir "$candidate"
while IFS= read -r path; do
  case "$path" in
    index.html|problem-generator.js|app-state.js|learning-analytics.js|adaptive-planner.js|assets/*.png)
      ;;
    *)
      echo "Unexpected production path in DEPLOY_MANIFEST: $path" >&2
      exit 1
      ;;
  esac

  source_path="$site/$path"
  if [[ ! -f "$source_path" ]]; then
    source_path="$BASE/current/$path"
  fi
  test -s "$source_path" || {
    echo "Production file is unavailable in both the update and current release: $path" >&2
    exit 1
  }

  install -d "$(dirname "$candidate/$path")"
  cp "$source_path" "$candidate/$path"
done < "$manifest"

while IFS= read -r path; do
  case "$path" in
    index.html|problem-generator.js|app-state.js|learning-analytics.js|adaptive-planner.js|RELEASE_COMMIT|DEPLOY_MANIFEST)
      ;;
    assets/*.png)
      grep -Fxq "$path" "$manifest" || {
        echo "Archive asset is absent from DEPLOY_MANIFEST: $path" >&2
        exit 1
      }
      ;;
  esac
done < <(find "$site" -type f -printf '%P\n' | sort)

printf '%s\n' "$commit" > "$candidate/RELEASE_COMMIT"

release="$BASE/releases/$commit"
if [[ -e "$release" ]]; then
  test "$(tr -d '\r\n' < "$release/RELEASE_COMMIT")" = "$commit" || {
    echo "Existing release metadata does not match $commit." >&2
    exit 1
  }
else
  mkdir -p "$BASE/releases"
  mv "$candidate" "$release"
fi

old_release=$(readlink -f "$BASE/current" 2>/dev/null || true)

activate_release() {
  local target=$1
  ln -sfn "$target" "$BASE/.current.next"
  mv -Tf "$BASE/.current.next" "$BASE/current"
  /usr/bin/docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
  /usr/bin/docker run -d \
    --name "$CONTAINER" \
    --restart unless-stopped \
    --network "$NETWORK" \
    --mount "type=bind,src=$BASE/current,dst=/srv,readonly" \
    "$IMAGE" caddy file-server --root /srv --listen :80 >/dev/null
}

if ! activate_release "$release"; then
  echo "Container activation failed; restoring the previous release." >&2
  if [[ -n "$old_release" && -d "$old_release" ]]; then
    activate_release "$old_release" || true
  fi
  exit 1
fi

sleep 2
container_ip=$(/usr/bin/docker inspect \
  --format "{{with index .NetworkSettings.Networks \"$NETWORK\"}}{{.IPAddress}}{{end}}" \
  "$CONTAINER")

health_body="$incoming/health.html"
if [[ -z "$container_ip" ]] \
  || ! /usr/bin/curl -fsS --max-time 10 --output "$health_body" "http://$container_ip/" \
  || ! grep -q '佐佐的100以内加减法' "$health_body"; then
  echo "Post-deployment health check failed; restoring the previous release." >&2
  if [[ -n "$old_release" && -d "$old_release" ]]; then
    activate_release "$old_release" || true
  fi
  exit 1
fi

echo "Deployed kids-math commit $commit"
