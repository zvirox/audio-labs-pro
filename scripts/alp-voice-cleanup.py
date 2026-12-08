#!/usr/bin/env python3
"""List (and optionally delete) evaluation-created voice profiles.

Older evaluation runs wrote their `voice_design` results into the real app data
directory, which left stray "Eval Voice" profiles in the Voice Library. The
suite now runs against a throw-away data directory; this helper is the opt-in
cleanup for what earlier runs already wrote.

Usage:
    scripts/alp-voice-cleanup.py            # dry run: list matches only
    scripts/alp-voice-cleanup.py --yes      # delete the listed profiles

Nothing is deleted without the explicit --yes flag, and only profiles whose
*name* matches the evaluator's pattern are touched.
"""

import argparse
import json
import os
import shutil
import sys
from pathlib import Path

# Names written by the evaluation harness (scripts/mcp_eval_scenarios.py).
EVAL_NAME_PATTERNS = ("eval voice", "eval_take", "eval-take", "eval take")


def voices_root() -> Path:
    # Mirrors alp_core::AppDirs: the data root is ALP_DATA_HOME (used as-is)
    # or $XDG_DATA_HOME/alp; profiles live in <data>/voices/<id>/profile.json.
    override = os.environ.get("ALP_DATA_HOME")
    if override:
        return Path(override) / "voices"
    xdg = os.environ.get("XDG_DATA_HOME") or str(Path.home() / ".local" / "share")
    return Path(xdg) / "alp" / "voices"


def is_eval_profile(profile: dict) -> bool:
    name = str(profile.get("name", "")).strip().lower()
    return any(pattern in name for pattern in EVAL_NAME_PATTERNS)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--yes",
        action="store_true",
        help="actually delete the matched profiles (default: dry run)",
    )
    args = parser.parse_args()

    root = voices_root()
    if not root.is_dir():
        print(f"No voice store at {root} — nothing to clean.")
        return 0

    matches = []
    for entry in sorted(root.glob("*/profile.json")):
        try:
            profile = json.loads(entry.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        if isinstance(profile, dict) and is_eval_profile(profile):
            matches.append((entry.parent, str(profile.get("name", entry.parent.name))))

    if not matches:
        print(f"No evaluation profiles found in {root}.")
        return 0

    print(f"{len(matches)} evaluation profile(s) in {root}:")
    for path, name in matches:
        print(f"  - {name}  ({path.name}/)")

    if not args.yes:
        print("\nDry run only. Re-run with --yes to delete these profiles.")
        return 0

    deleted = 0
    for path, name in matches:
        try:
            shutil.rmtree(path)
            deleted += 1
        except OSError as error:
            print(f"  ! could not delete {path.name}: {error}", file=sys.stderr)
    print(f"\nDeleted {deleted} profile(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())