#!/usr/bin/env bash
# Refreshes apt's package index with a time limit, and falls back once to the main Ubuntu archive.
#
# The runner's regional mirror (azure.archive.ubuntu.com) has crawled for hours at a time, and on
# 2026-12-04 its index fetch stalled until the calling step's limit, twice (#909). apt's own
# timeouts do not help while data still trickles in, so each attempt is bounded as a whole. If the
# first attempt fails or times out, the Ubuntu archive URIs in the apt sources switch to
# archive.ubuntu.com and exactly one more attempt follows; its exit status is this script's. The
# main archive is signed with the same Ubuntu key, so the index stays verified. `-q` (not `-qq`)
# keeps the host of every Hit/Get line in the log, so a stall shows which host it was.
# The first attempt passes --error-on=any because apt otherwise reports a failed index fetch (a dead
# connection, apt's own 30 s timeout) as a warning and exits 0, which would skip the fallback; the
# second attempt does not, so a hiccup of a third-party repository still only warns.
#
# Usage: update-package-index.sh
# Environment: APT_ETC (default /etc/apt), APT_INDEX_FIRST_TIMEOUT_S (default 240),
# APT_INDEX_SECOND_TIMEOUT_S (default 300).
set -euo pipefail

apt_etc="${APT_ETC:-/etc/apt}"
first="${APT_INDEX_FIRST_TIMEOUT_S:-240}"
second="${APT_INDEX_SECOND_TIMEOUT_S:-300}"

if timeout "$first" sudo apt-get update -q --error-on=any; then
  exit 0
fi

echo "::warning::apt-get update failed or timed out after up to ${first}s; retrying once from archive.ubuntu.com instead of azure.archive.ubuntu.com"
shopt -s nullglob
files=("$apt_etc/sources.list" "$apt_etc"/sources.list.d/*.list "$apt_etc"/sources.list.d/*.sources)
for file in "${files[@]}"; do
  if [ -f "$file" ]; then
    sudo sed -i 's#\(://\)azure\.archive\.ubuntu\.com#\1archive.ubuntu.com#g' "$file"
  fi
done

timeout "$second" sudo apt-get update -q
