#!/usr/bin/env bash
# Usage: preview-gone.sh "<branch-name>"
# Removes the branch's preview if it has one (its PR was merged or closed, or the branch was deleted).
# Never removes dev's preview. Keeps the branch's row in the port registry, so its port never changes.
set -euo pipefail
BRANCH=${1:?branch name required}
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "unsupported branch name: $BRANCH" >&2; exit 1; }
if [ "$BRANCH" = dev ]; then
  echo "refusing to remove dev's preview" >&2
  exit 1
fi
PORT=$(/opt/preview/port-of.sh "$BRANCH")
if [ -z "$PORT" ]; then
  echo "no preview for $BRANCH"
  exit 0
fi
/opt/preview/preview-down.sh "$PORT"
echo "preview removed: $BRANCH (port $PORT)"
