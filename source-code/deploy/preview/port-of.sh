#!/usr/bin/env bash
# Usage: port-of.sh "<branch-name>"  ->  prints the branch's port, or nothing if it never had one.
# Lookup only: unlike port-for.sh it never gives a branch a new port.
set -euo pipefail
DB=/opt/preview/ports.db; BASE=9000
BRANCH=${1:?branch name required}
[[ "$BRANCH" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo "unsupported branch name: $BRANCH" >&2; exit 1; }
[ -f "$DB" ] || exit 0
ID=$(sqlite3 -cmd ".timeout 5000" "$DB" "SELECT id FROM ports WHERE branch='$BRANCH';" 2>/dev/null || true)
if [ -n "$ID" ]; then
  echo $((BASE + ID - 1))
fi
