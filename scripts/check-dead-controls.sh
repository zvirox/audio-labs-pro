#!/usr/bin/env bash
# Regression guard (FUNCTION_FIX_PLAN P5.2): every kit <Button> in the
# frontend must do something — an onClick handler, an explicit disabled
# state (with its reason in copy/title), or type="submit". Empty handlers
# (onClick={() => {}}) and onClick={undefined} count as dead. Fails CI
# with file:line for every offender.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${root}"

python3 - <<'PY'
import re
import sys
from pathlib import Path


def tag_end(text, start):
    """Index just past the '>' closing the JSX tag that opens at `start`."""
    i = start + 1
    depth = 0
    quote = None
    while i < len(text):
        c = text[i]
        if quote:
            if c == quote:
                quote = None
        elif c in '"\'`':
            quote = c
        elif c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
        elif c == '>' and depth == 0:
            return i
        i += 1
    return len(text)


has_click = re.compile(r'\bonClick\s*=')
empty_click = re.compile(r'\bonClick\s*=\s*\{\s*(?:\(\s*\)\s*=>\s*\{\s*\}|undefined)\s*\}')
has_disabled = re.compile(r'\bdisabled(?=[\s=}])')
is_submit = re.compile(r'\btype\s*=\s*(?:["\']submit["\']|\{\s*["\']submit["\']\s*\})')

offenders = []
total = 0
for path in sorted(Path('frontend/src').rglob('*.tsx')):
    text = path.read_text()
    for m in re.finditer(r'<Button(?=[\s>])', text):
        total += 1
        tag = text[m.start():tag_end(text, m.start())]
        dead = (
            empty_click.search(tag)
            or not (has_click.search(tag) or has_disabled.search(tag) or is_submit.search(tag))
        )
        if dead:
            line = text[:m.start()].count('\n') + 1
            offenders.append(f"{path}:{line}: {' '.join(tag.split())[:110]}")

print(f'check-dead-controls: {total} <Button> usage(s) scanned')
if offenders:
    print('FAIL: <Button> without onClick, disabled reason, or submit type:')
    for offender in offenders:
        print(f'  {offender}')
    sys.exit(1)
print('check-dead-controls: OK (no dead buttons)')
PY
