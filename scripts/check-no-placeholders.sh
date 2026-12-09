#!/usr/bin/env bash
# Build-plan rule: no fake data or example placeholders in shipped UI or
# start-up state. Fails if sample names, times, paths or demo seeds appear in
# frontend sources, in the production bundle, or in non-test Rust code.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${root}"

PATTERNS=(
  "/path/to"
  "Marcus Reed"
  "Linus Sebastian"
  "Studio Narrator"
  "Radio Broadcaster"
  "AI Audio Revolution"
  "Lead Vocal"
  "ADR Dub Dialogue"
  "Today at"
  "demo-take"
  "ui-demo"
  "Welcome to Audio Labs Pro"
  "Eval Voice"
  "Lorem"
)

status=0
hits=0

scan_rust() {
  local file="$1"
  # Test-only files and directories are exempt.
  case "$file" in
    */tests.rs|*/tests/*|*/.git/*) return 0 ;;
  esac
  local line
  while IFS= read -r line; do
    for pattern in "${PATTERNS[@]}"; do
      if [[ "$line" == *"$pattern"* ]]; then
        # Skip lines that only document the rule or the past.
        if [[ "$line" =~ ^[[:space:]]*(//|///|//!|\#|\*) ]]; then
          continue
        fi
        printf 'FAIL %s -> %s\n' "$file" "$pattern"
        hits=$((hits + 1))
        status=1
      fi
    done
  done < <(grep -n -F -f <(printf '%s\n' "${PATTERNS[@]}") "$file" 2>/dev/null || true)
}

scan_frontend() {
  local file="$1"
  case "$file" in
    */ipc/mock/*|*.test.*|*/tests/*|*/.git/*) return 0 ;;
  esac
  local line
  while IFS= read -r line; do
    for pattern in "${PATTERNS[@]}"; do
      if [[ "$line" == *"$pattern"* ]]; then
        printf 'FAIL %s -> %s\n' "$file" "$pattern"
        hits=$((hits + 1))
        status=1
      fi
    done
    if [[ "$line" =~ placeholder=\"(/|e\.g\.) ]]; then
      printf 'FAIL %s -> example placeholder attribute\n' "$file"
      hits=$((hits + 1))
      status=1
    fi

    # P0.6 regressions: mock-state declarations, nondeterministic data and
    # timestamp-built record ids must live only under ipc/mock/ (or tests).
    if [[ "$line" =~ (^|[^A-Za-z])(let|const|var|function)[[:space:]]+mock[A-Z] ]]; then
      printf 'FAIL %s -> mock declaration outside ipc/mock/\n' "$file"
      hits=$((hits + 1))
      status=1
    fi
    if [[ "$line" == *"Math.random("* ]]; then
      printf 'FAIL %s -> Math.random( outside ipc/mock/\n' "$file"
      hits=$((hits + 1))
      status=1
    fi
    if [[ "$line" =~ peak_db:[[:space:]]*- ]]; then
      printf 'FAIL %s -> hardcoded negative peak_db\n' "$file"
      hits=$((hits + 1))
      status=1
    fi
    if [[ "$line" == *"Date.now()"* && "$line" =~ id[[:space:]]*: ]]; then
      printf 'FAIL %s -> Date.now() record id\n' "$file"
      hits=$((hits + 1))
      status=1
    fi
  done < "$file"
}

# 1. Frontend sources (mock/ and test files exempt).
while IFS= read -r -d '' file; do
  scan_frontend "$file"
done < <(find frontend/src -type f \( -name '*.ts' -o -name '*.tsx' -o -name '*.css' \) -print0 | sort -z)

# 2. Production bundle, if it was built.
if [[ -d frontend/dist ]]; then
  while IFS= read -r -d '' file; do
    for pattern in "${PATTERNS[@]}"; do
      if grep -q -F -- "$pattern" "$file" 2>/dev/null; then
        printf 'FAIL %s -> %s\n' "$file" "$pattern"
        hits=$((hits + 1))
        status=1
      fi
    done
  done < <(find frontend/dist -type f \( -name '*.js' -o -name '*.css' -o -name '*.html' \) -print0 | sort -z)
fi

# 3. Non-test Rust in the desktop and session crates.
while IFS= read -r -d '' file; do
  scan_rust "$file"
done < <(find crates/alp-session/src crates/alp-desktop/src -type f -name '*.rs' -print0 | sort -z)

if (( status == 0 )); then
  echo "check-no-placeholders: OK (no sample data or example placeholders in shipped code)"
fi
exit "$status"