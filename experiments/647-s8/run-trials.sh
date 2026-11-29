#!/usr/bin/env bash
# Experiment 647-S8 (PR 2 of #776): interleaved trials of both sides. Usage: run-trials.sh <replica-dir>
# Needs out-baseline and out-spike at the repository root (build-pair.sh). A trial selects its side
# by moving out-<side> to out and back. ROUNDS (default 3) rounds, ordered B S | S B | B S, after a
# discarded warm-up per side.
#
# Each trial runs three scenarios, each in its own Playwright run with its own exit code and log:
#   zoom-on   canvas-zoom.perf.ts, test "canvas zoom sweep, far view on"  (--grep "far view on")
#   zoom-off  canvas-zoom.perf.ts, test "canvas zoom sweep, far view off" (--grep "far view off")
#   drag      canvas-drag.perf.ts (three 240-frame drags; a profiled drag with OPENCOVE_DRAG_PROFILE=1)
# The perf test declares one test per far-view setting and seeds `canvasFarViewEnabled` itself, so
# no switch is needed. A red run is data: its exit code is recorded and the script carries on. It
# fails only on infrastructure errors.
set -uo pipefail

out_dir="${1:?usage: run-trials.sh <replica-dir>}"
rounds="${ROUNDS:-3}"
export CI="${CI:-true}"
mkdir -p "$out_dir"
out_dir="$(cd "$out_dir" && pwd)"
perf_config=tests/perf/playwright.config.ts

for side in baseline spike; do
  if [ ! -f "out-$side/main/index.js" ]; then
    echo "::error::out-$side is missing; run build-pair.sh first"
    exit 1
  fi
done
if [ -e out ]; then
  echo "::error::out exists; a trial needs the sides to be named out-baseline and out-spike"
  exit 1
fi

if [ "$(uname -s)" = Linux ]; then
  display=(xvfb-run -a -s "-screen 0 1600x1200x24")
else
  display=()
fi
# macOS ships bash 3.2: an empty array needs the ${display[@]+...} form under set -u.

current_side=""
restore() {
  if [ -n "$current_side" ] && [ -d out ]; then
    mv out "out-$current_side"
  fi
  current_side=""
}
trap restore EXIT

clean_temp() {
  if [ -n "${RUNNER_TEMP:-}" ]; then rm -rf "${RUNNER_TEMP}/opencove-e2e" || true; fi
  rm -rf /tmp/opencove-e2e || true
  rm -rf /tmp/cove-e2e-user-data-* || true
}

# run_zoom <prefix> <on|off>: one zoom sweep; its report is copied to <prefix>-zoom-<on|off>/.
run_zoom() {
  local prefix="$1" far_view="$2"
  local name="$out_dir/$prefix-zoom-$far_view"
  mkdir -p "$name"
  rm -f test-results/perf/canvas-zoom.json
  ${display[@]+"${display[@]}"} pnpm exec playwright test -c "$perf_config" canvas-zoom.perf.ts \
    --grep "far view $far_view" >"$name.log" 2>&1
  echo $? >"$name.exit"
  cp test-results/perf/canvas-zoom.json "$name/canvas-zoom.json" 2>/dev/null || true
}

# run_drag <prefix>: the perf drag; timings.json and drag.cpuprofile land in <prefix>-drag/.
run_drag() {
  local prefix="$1"
  local name="$out_dir/$prefix-drag"
  mkdir -p "$name"
  OPENCOVE_DRAG_REPORT_DIR="$name" \
    ${display[@]+"${display[@]}"} pnpm exec playwright test -c "$perf_config" canvas-drag.perf.ts \
    >"$name.log" 2>&1
  echo $? >"$name.exit"
  rm -f "$name/drag.trace.json" "$name/scene.png"
}

# trial <side> <prefix> <scenario>...
trial() {
  local side="$1" prefix="$2"
  shift 2
  mv "out-$side" out
  current_side="$side"
  local scenario
  for scenario in "$@"; do
    clean_temp
    echo "== $prefix ($side) $scenario $(date -u +%H:%M:%S)"
    case "$scenario" in
      zoom-on) run_zoom "$prefix-$side" on ;;
      zoom-off) run_zoom "$prefix-$side" off ;;
      drag) run_drag "$prefix-$side" ;;
    esac
  done
  clean_temp
  restore
}

runner_info="$(node -e '
const fs = require("node:fs")
const os = require("node:os")
const { execSync } = require("node:child_process")
const sh = command => { try { return execSync(command, { encoding: "utf8" }).trim() } catch { return null } }
const pairPath = process.argv[1]
const info = {
  uname: sh("uname -a"),
  cpus: os.cpus().length,
  cpuModel: os.cpus()[0]?.model ?? null,
  memoryGiB: Math.round(os.totalmem() / 2 ** 30),
  platform: process.platform,
  arch: process.arch,
  node: process.version,
  electron: sh("node -p \"require(\\\"electron/package.json\\\").version\""),
  pair: fs.existsSync(pairPath) ? JSON.parse(fs.readFileSync(pairPath, "utf8")) : null,
  builds: Object.fromEntries(["baseline", "spike"].map(side => {
    try { return [side, fs.readFileSync(`out-${side}/BUILD_REVISION`, "utf8").trim()] } catch { return [side, null] }
  })),
}
fs.writeFileSync(process.argv[2], JSON.stringify(info, null, 2) + "\n")
console.log(JSON.stringify(info))
' "$out_dir/pair.json" "$out_dir/runner.json")"
echo "$runner_info"

# Discarded warm-up: file system caches, first-launch costs.
for side in baseline spike; do
  trial "$side" warmup zoom-on
done

for round in $(seq 1 "$rounds"); do
  if [ $((round % 2)) -eq 1 ]; then order=(baseline spike); else order=(spike baseline); fi
  for side in "${order[@]}"; do
    trial "$side" "r$round" zoom-on zoom-off drag
  done
done

if ! ls "$out_dir"/r*-*-zoom-*/canvas-zoom.json >/dev/null 2>&1; then
  echo "::error::no zoom sweep report was produced"
  exit 1
fi
if ! ls "$out_dir"/r*-*-drag/timings.json >/dev/null 2>&1; then
  echo "::error::no drag report was produced"
  exit 1
fi
