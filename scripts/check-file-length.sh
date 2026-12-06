#!/usr/bin/env bash
# Build-plan rule: no source file over 1,500 lines (Rust and frontend TS/TSX).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

limit=1500
warn=1000
status=0

while IFS= read -r -d '' file; do
  if head -n 3 "$file" | grep -q '@generated'; then
    continue
  fi
  lines=$(wc -l <"$file")
  if (( lines > limit )); then
    printf 'FAIL %5d lines (limit %d): %s\n' "$lines" "$limit" "$file"
    status=1
  elif (( lines > warn )); then
    printf 'WARN %5d lines (soft %d): %s\n' "$lines" "$warn" "$file"
  fi
done < <(find crates -type f -name '*.rs' -print0 | sort -z)

# Frontend sources follow the same rule (hard 1,500 / soft 1,000).
while IFS= read -r -d '' file; do
  if head -n 3 "$file" | grep -q '@generated'; then
    continue
  fi
  lines=$(wc -l <"$file")
  if (( lines > limit )); then
    printf 'FAIL %5d lines (limit %d): %s\n' "$lines" "$limit" "$file"
    status=1
  elif (( lines > warn )); then
    printf 'WARN %5d lines (soft %d): %s\n' "$lines" "$warn" "$file"
  fi
done < <(find frontend/src -type f \( -name '*.ts' -o -name '*.tsx' \) -print0 | sort -z)

if (( status == 0 )); then
  echo "check-file-length: OK (no source file over ${limit} lines)"
fi
exit "$status"
