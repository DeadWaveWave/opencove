#!/usr/bin/env bash
# Experiment 647-S8 (PR 2 of #776): the spike may differ from the baseline only where PR 2 does.
# Usage: check-pair.sh <replica-dir>   (writes <replica-dir>/pair.json)
# BASELINE_REF defaults to the pushed baseline branch, SPIKE_REF to HEAD, MAIN_REF to origin/main.
#
# Allowed to differ:
#   - src/ (as in S6's check);
#   - PR 2's tests: tests/unit/, tests/support/, tests/e2e/ (spec files, their helpers and
#     tests/e2e/budget/, the E2E budget files);
#   - DEVELOPMENT.md and docs/ui/VIEWPORT_NAVIGATION_STANDARD.md (the navigation standard);
#   - the two gate baselines PR 2 lowers, read only by their checks: scripts/canvas-state-ratchet.json
#     (ref-write) and harness/architecture/ratchet.json (the shell handler it deletes).
#   - run 4 (S9 PR 4): scripts/dead-code-ratchet.json, a gate baseline read only by the dead-code check.
# Never allowed, even inside those directories: tests/perf/ and every file it imports, transitively
# (perf-closure.mjs). Both sides run the spike's checkout of those files, so they stay identical,
# as do package.json, the lockfile, the build configuration, scripts/ and this harness. If PR 2
# changes one of them, its version goes into the baseline too, so both sides carry it.
set -euo pipefail

out_dir="${1:?usage: check-pair.sh <replica-dir>}"
baseline_ref="${BASELINE_REF:-origin/claude/experiment-647-s8-baseline}"
spike_ref="${SPIKE_REF:-HEAD}"
main_ref="${MAIN_REF:-origin/main}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

mkdir -p "$out_dir"
base="$(git rev-parse "$baseline_ref^{commit}")"
spike="$(git rev-parse "$spike_ref^{commit}")"

if ! git merge-base --is-ancestor "$base" "$spike"; then
  echo "::error::the baseline $base is not an ancestor of the spike $spike"
  exit 1
fi

allowed() {
  case "$1" in
    src/*) return 0 ;;
    tests/unit/* | tests/support/* | tests/e2e/*) return 0 ;;
    DEVELOPMENT.md | docs/ui/VIEWPORT_NAVIGATION_STANDARD.md) return 0 ;;
    scripts/canvas-state-ratchet.json | harness/architecture/ratchet.json | scripts/dead-code-ratchet.json) return 0 ;;
    *) return 1 ;;
  esac
}

# The files the perf run loads, read at the spike: a file can only enter that set through a change
# to a file already in it, which the check below refuses.
closure_file="$(mktemp)"
trap 'rm -f "$closure_file"' EXIT
if [ "$(git rev-parse HEAD)" = "$spike" ]; then
  node "$here/perf-closure.mjs" >"$closure_file"
else
  # SPIKE_REF is not checked out (a local dry run): read the spike's tree in a scratch copy.
  tree_dir="$(mktemp -d)"
  git archive "$spike" tests scripts | tar -x -C "$tree_dir"
  (cd "$tree_dir" && node "$here/perf-closure.mjs") >"$closure_file"
  rm -rf "$tree_dir"
fi

refused=()
while IFS= read -r file; do
  [ -n "$file" ] || continue
  if grep -Fxq -- "$file" "$closure_file"; then
    refused+=("$file (the perf run loads it)")
  elif ! allowed "$file"; then
    refused+=("$file")
  fi
done < <(git diff --name-only --no-renames "$base" "$spike")

if [ "${#refused[@]}" -gt 0 ]; then
  echo "::error::the spike changes files the pair check does not allow:"
  printf '  %s\n' "${refused[@]}"
  echo "A change to a file the perf run loads belongs in the baseline as well, so both sides carry it."
  exit 1
fi

main_base="$(git merge-base "$base" "$main_ref")"
echo "base (merge-base of baseline and $main_ref): $main_base"
echo "baseline: $base"
echo "spike:    $spike"
echo "commits in $main_base..$base (expected: the harness commit, and PR 2's version of any file the perf run loads):"
git log --oneline "$main_base..$base"
echo "files the perf run loads (identical on both sides):"
sed 's/^/  /' "$closure_file"
echo "files changed by the spike:"
git diff --name-only --no-renames "$base" "$spike"

BASE_SHA="$base" SPIKE_SHA="$spike" MAIN_SHA="$main_base" node -e '
const fs = require("node:fs")
fs.writeFileSync(process.argv[1], JSON.stringify({
  base: process.env.MAIN_SHA,
  baseline: process.env.BASE_SHA,
  spike: process.env.SPIKE_SHA,
}, null, 2) + "\n")
' "$out_dir/pair.json"
