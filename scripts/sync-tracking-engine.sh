#!/usr/bin/env bash
# Vendors the mediapipe-tracking-overlay engine into engine/tracking_overlay/.
#
# The app never reads the skill folder at runtime: end users won't have it.
# Run this after the skill changes, then review the diff and update
# lib/tracking-engine.js if any flag or output name moved.
#
#   scripts/sync-tracking-engine.sh [path/to/mediapipe-tracking-overlay]
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${1:-$HOME/.agents/skills/mediapipe-tracking-overlay}"
DEST="$REPO/engine/tracking_overlay"

if [ ! -f "$SRC/scripts/track_overlay.py" ]; then
  echo "No engine at $SRC (expected scripts/track_overlay.py)" >&2
  exit 1
fi

mkdir -p "$DEST"
# The skill's own setup/preflight scripts and venv are not used by the app:
# it builds its own environment in its data folder (lib/tracking.js).
rsync -a --delete \
  --exclude "__pycache__/" --exclude "*.pyc" --exclude ".DS_Store" \
  --exclude "setup.sh" --exclude "check_env.sh" \
  --exclude "ENGINE_VERSION.json" --exclude "requirements.txt" \
  "$SRC/scripts/" "$DEST/"
cp "$SRC/requirements.txt" "$DEST/requirements.txt"

HASH="$(cd "$DEST" && find . -type f \( -name '*.py' -o -name '*.json' -o -name '*.txt' \) ! -name ENGINE_VERSION.json -print0 \
  | sort -z | xargs -0 shasum -a 256 | shasum -a 256 | cut -c1-12)"
cat > "$DEST/ENGINE_VERSION.json" <<JSON
{
  "name": "mediapipe-tracking-overlay",
  "hash": "$HASH",
  "syncedAt": "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
}
JSON
echo "Synced engine $HASH -> $DEST"
