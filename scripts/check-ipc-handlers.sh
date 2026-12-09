#!/usr/bin/env bash
# Regression guard (FUNCTION_FIX_PLAN P5.1): every Tauri command name invoked
# from frontend/src/ipc must be registered in the desktop `generate_handler!`
# list. A frontend/backend rename on only one side fails the build here
# instead of at runtime with "command not found".
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${root}"

python3 - <<'PY'
import re
import sys
from pathlib import Path

main = Path('crates/alp-desktop/src/main.rs').read_text()
marker = 'generate_handler!['
start = main.index(marker) + len(marker)
depth = 1
i = start
while depth:
    if main[i] == '[':
        depth += 1
    elif main[i] == ']':
        depth -= 1
    i += 1
block = main[start:i - 1]
handlers = set(re.findall(r'([a-z_][a-z0-9_]*)\s*(?:,|$)', block))
handlers |= set(re.findall(r'::([a-z_][a-z0-9_]*)', block))

invoke_re = re.compile(r"""invoke\s*(?:<[^>]*>)?\s*\(\s*['"]([a-z_][a-z0-9_]*)['"]""")
invokes = {}
for path in sorted(Path('frontend/src/ipc').rglob('*.ts')):
    text = path.read_text()
    for m in invoke_re.finditer(text):
        line = text[:m.start()].count('\n') + 1
        invokes.setdefault(m.group(1), []).append(f'{path}:{line}')

missing = {k: v for k, v in invokes.items() if k not in handlers}
unused = sorted(handlers - set(invokes))
print(f'check-ipc-handlers: {len(invokes)} invoked command(s), {len(handlers)} registered handler(s)')
for name in unused:
    print(f'  note: handler registered but not invoked from frontend/src/ipc: {name}')
if missing:
    print('FAIL: invoked command(s) with no generate_handler! registration:')
    for name in sorted(missing):
        for where in missing[name]:
            print(f'  {name}  <-  {where}')
    sys.exit(1)
print('check-ipc-handlers: OK (every invoke() has a registered handler)')
PY
