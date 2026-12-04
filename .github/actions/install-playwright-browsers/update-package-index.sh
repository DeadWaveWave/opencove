#!/usr/bin/env bash
# Refreshes apt's package index with a time limit, and falls back once to the main Ubuntu archive.
#
# The runner's regional Ubuntu mirror has crawled for hours at a time, and on 2026-12-04 the index
# fetch stalled until the calling step's limit, twice (#909). apt's own timeouts do not help while
# data still trickles in, so each attempt is bounded as a whole. The regional host varies by runner
# (azure.archive.ubuntu.com, us-east-1.ec2.archive.ubuntu.com, ...), and current images name it as
# the first entry of the mirror list /etc/apt/apt-mirrors.txt, which the sources read through
# `mirror+file:`; older images name it in the sources directly. If the first attempt fails or
# times out, every regional `<region>.archive.ubuntu.com` host in the sources and the mirror list
# switches to archive.ubuntu.com and exactly one more attempt follows; its exit status is this
# script's. The main archive is signed with the same Ubuntu key, so the index stays verified.
# `-q` (not `-qq`) keeps the host of every Hit/Get line in the log, so a stall shows which it was.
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

echo "::warning::apt-get update failed or timed out after up to ${first}s; retrying once from archive.ubuntu.com instead of the regional Ubuntu mirror"
shopt -s nullglob
files=(
  "$apt_etc/apt-mirrors.txt"
  "$apt_etc/sources.list"
  "$apt_etc"/sources.list.d/*.list
  "$apt_etc"/sources.list.d/*.sources
)
for file in "${files[@]}"; do
  if [ -f "$file" ]; then
    sudo sed -i 's#\(://\)[A-Za-z0-9-][A-Za-z0-9.-]*\.archive\.ubuntu\.com#\1archive.ubuntu.com#g' "$file"
  fi
done

timeout "$second" sudo apt-get update -q
