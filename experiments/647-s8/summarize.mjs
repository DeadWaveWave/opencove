#!/usr/bin/env node
// Experiment 647-S8 summarizer: PR 2 of #776 (Decision 11) against the budget of #647 Decision 6.
// No dependencies.
//
//   node summarize.mjs <replica-dir>                        one replica
//   node summarize.mjs --combined [--out <dir>] <dir>...    several replicas or attempts, and the verdict
//
// A replica is a directory holding what run-trials.sh wrote, per round k and side:
//   r<k>-<side>-zoom-on.{exit,log}   r<k>-<side>-zoom-on/canvas-zoom.json
//   r<k>-<side>-zoom-off.{exit,log}  r<k>-<side>-zoom-off/canvas-zoom.json
//   r<k>-<side>-drag.{exit,log}      r<k>-<side>-drag/{timings.json,drag.cpuprofile}
// plus pair.json and runner.json. Sides come from the file names, never from timings.json's revision.
//
// Checks, per scenario (zoom far view on, zoom far view off, drag) and per replica:
//   runs  every run of both sides is green and reported numbers (experiment A's A1 rule);
//   fps   median fps >= 95% of the baseline;
//   p95   median p95 frame interval <= baseline + 2 ms;
//   lof   median long animation frames <= baseline;
//   win   zero window commits. The drag: every window but the dragged one (the scene's terminals are
//         idle). The zoom: every window without a terminal (notes and tasks) must stay at zero. The
//         20 printing terminals' headers already commit on main at a steady rate per second, at
//         rest as during the sweep (their output drives it; their node props do not change), and
//         that rate differs between launches. So each launch's zoom-caused change is compared: its
//         rate during the sweep minus its rate at rest. The absolute rates are printed as INFO.
// Verdict rule (experiment A, design note section 5):
//   - fps, p95, lof: PASS when the point estimate meets the budget. FAIL only when it misses by more
//     than the baseline's own launch-to-launch spread on that runner (the noise band) and that band
//     is not wider than one budget step. Otherwise INCONCLUSIVE.
//   - runs: FAIL when the spike fails a run the baseline passed every time; INCONCLUSIVE when the
//     baseline failed a run.
//   - win: FAIL when the spike commits a window and the baseline never does; INCONCLUSIVE when the
//     baseline commits windows too. The zoom's printing terminals: per launch, header commits per
//     second from the first step until 600 ms after the last, minus those per second in the 2 s at
//     rest before the sweep. PASS when the spike's median change is at most the baseline's, FAIL
//     when it exceeds it by more than the spread of the baseline launches' changes, INCONCLUSIVE in
//     between. The zoom's win is the worse of its two parts.
//   - Replicas combine per check: all PASS -> PASS; PASS with anything else -> INCONCLUSIVE (the
//     runners disagree); FAIL with no PASS -> FAIL. The experiment passes when every combined check
//     passes, and fails when any fails.
// Readout, not a gate: WorkspaceCanvasInner commits per sweep (expected: about one per step on the
// baseline, at most 2 on the spike).

import fs from 'node:fs'
import path from 'node:path'

const print = text => process.stdout.write(`${text}\n`)
const printError = text => process.stderr.write(`${text}\n`)

const SIDES = ['baseline', 'spike']
const MOVING = 'drag-note-7'
const INNER = 'WorkspaceCanvasInner'
const SCENARIOS = [
  { id: 'zoom-on', title: 'zoom sweep, far view on', kind: 'zoom', key: 'farView:on' },
  { id: 'zoom-off', title: 'zoom sweep, far view off', kind: 'zoom', key: 'farView:off' },
  { id: 'drag', title: 'drag, 100 windows', kind: 'drag' },
]
const CHECK_TITLES = {
  runs: 'runs green (spike)',
  fps: 'median fps, spike / baseline (>= 95%)',
  p95: 'p95 frame interval, delta (<= +2 ms)',
  lof: 'long animation frames, spike vs baseline (no more)',
  win: 'window commits (spike = 0; zoom: terminal sweep-minus-rest rate no more than baseline)',
}
const CHECKS = Object.keys(CHECK_TITLES)
const BUDGET = { fpsPercent: 95, p95Ms: 2 }
// The width of one budget step, used to decide that a runner "cannot resolve the budget".
const BUDGET_WIDTH = { fps: 5, p95: 2, longFrames: 1 }
const READOUT_SPIKE_MAX = 2
// Window kind families that host a PTY: the zoom scene's 20 terminals, which print.
const TERMINAL_FAMILIES = new Set(['shell', 'ai'])

// ---------------------------------------------------------------- helpers

const median = values => {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b)
  if (sorted.length === 0) {
    return null
  }
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
const range = values => {
  const finite = values.filter(Number.isFinite)
  return finite.length === 0 ? null : Math.max(...finite) - Math.min(...finite)
}
const sum = values => values.reduce((total, value) => total + value, 0)
const fmt = (value, digits = 1) =>
  value === null || value === undefined || !Number.isFinite(value)
    ? 'n/a'
    : Number(value.toFixed(digits)).toString()
const signed = (value, digits = 1) =>
  (Number.isFinite(value) && value >= 0 ? '+' : '') + fmt(value, digits)
const sha = value => (typeof value === 'string' ? value.slice(0, 8) : 'n/a')
const list = values => (values.length ? values.map(value => fmt(value, 0)).join(', ') : 'none')
const sumRecord = record =>
  record && typeof record === 'object' ? sum(Object.values(record).filter(Number.isFinite)) : null

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
function readExit(file) {
  try {
    return Number.parseInt(fs.readFileSync(file, 'utf8').trim(), 10)
  } catch {
    return null
  }
}

/** Busy ms per frame of a profiled 120-frame drag: samples whose node is not (idle). */
function readProfileBusyMs(file, frames = 120) {
  const profile = readJson(file)
  if (!profile?.nodes || !profile.samples || !profile.timeDeltas) {
    return null
  }
  const idle = new Set(
    profile.nodes.filter(node => node.callFrame?.functionName === '(idle)').map(node => node.id),
  )
  let busyUs = 0
  profile.samples.forEach((nodeId, index) => {
    if (!idle.has(nodeId)) {
      busyUs += profile.timeDeltas[index] ?? 0
    }
  })
  return busyUs / 1000 / frames
}

/** Adds up `{ "<component or kind>:<cause>": count }` maps and returns the top entries as text. */
function topCauses(maps, prefix, count = 3) {
  const totals = {}
  for (const map of maps) {
    for (const [key, value] of Object.entries(map ?? {})) {
      if (!prefix || key.startsWith(`${prefix}:`)) {
        const name = prefix ? key.slice(prefix.length + 1) : key
        totals[name] = (totals[name] ?? 0) + value
      }
    }
  }
  const entries = Object.entries(totals).sort((a, b) => b[1] - a[1])
  if (entries.length === 0) {
    return 'none'
  }
  return entries
    .slice(0, count)
    .map(([name, value]) => `${name} x${fmt(value / Math.max(1, maps.length), 0)}`)
    .join(', ')
}

// ---------------------------------------------------------------- one sample per sweep or drag

const pick = (record, keep) =>
  record ? sumRecord(Object.fromEntries(Object.entries(record).filter(([key]) => keep(key)))) : null
const perSecond = (count, ms) =>
  Number.isFinite(count) && Number.isFinite(ms) && ms > 0 ? (count * 1000) / ms : null

function zoomMetrics(sweep) {
  const metrics = zoomRates(sweep)
  return {
    ...metrics,
    // The zoom-caused change of the terminals' header commit rate in this launch.
    terminalZoomDelta:
      metrics.terminalCommitsPerSecond !== null && metrics.terminalCommitsPerSecondIdle !== null
        ? metrics.terminalCommitsPerSecond - metrics.terminalCommitsPerSecondIdle
        : null,
  }
}

function zoomRates(sweep) {
  const settledWindows = sweep.windowCommitsSettled ?? sweep.windowCommits ?? null
  const isTerminal = family => TERMINAL_FAMILIES.has(family)
  return {
    frames: sweep.frames,
    // The report's fps is rounded to an integer, a step of 5-15% at the runners' zoom rates.
    fps: Number.isFinite(sweep.fpsExact) ? sweep.fpsExact : sweep.fps,
    p95: sweep.p95,
    // Older reports have no count, only the summed duration.
    longFrames: Number.isFinite(sweep.longFrames) ? sweep.longFrames : null,
    longFrameMs: sweep.longFrameMs,
    // The check reads the settled count, so a commit after the last step is not missed.
    windowCommits: sumRecord(settledWindows),
    windowCommitsDuring: sumRecord(sweep.windowCommits),
    windowCommitsByFamily: settledWindows,
    staticWindowCommits: pick(settledWindows, family => !isTerminal(family)),
    terminalWindowCommits: pick(settledWindows, isTerminal),
    // The settled count spans the sweep and the 600 ms after it.
    terminalCommitsPerSecond: perSecond(
      pick(settledWindows, isTerminal),
      (Number.isFinite(sweep.sweepMs) ? sweep.sweepMs : (sweep.frames * 1000) / sweep.fps) + 600,
    ),
    // Terminal header commits per second, with the camera at rest and during the sweep.
    terminalCommitsPerSecondIdle: perSecond(
      pick(sweep.idleWindowCommits, isTerminal),
      sweep.idleMs,
    ),
    terminalCommitsPerSecondSweep: perSecond(pick(sweep.windowCommits, isTerminal), sweep.sweepMs),
    windowCommitCauses: sweep.windowCommitCauses ?? null,
    windowNodeCommitCauses: sweep.windowNodeCommitCauses ?? null,
    inner: sweep.canvasCommits ? (sweep.canvasCommits[INNER] ?? 0) : null,
    innerSettled: sweep.canvasCommitsSettled ? (sweep.canvasCommitsSettled[INNER] ?? 0) : null,
    canvasCommitsSettled: sweep.canvasCommitsSettled ?? sweep.canvasCommits ?? null,
    canvasCommitCauses: sweep.canvasCommitCauses ?? null,
    over220ms: Number.isFinite(sweep.over220ms) ? sweep.over220ms : null,
  }
}

function dragMetrics(drag) {
  const nonMoving = record =>
    record && typeof record === 'object'
      ? sum(
          Object.entries(record)
            .filter(([id]) => id !== MOVING)
            .map(([, count]) => count),
        )
      : null
  const headers = nonMoving(drag.windowCommitsByNode)
  const shells = nonMoving(drag.presentationCommits)
  const commits = drag.canvasCommits
  const causes = drag.canvasCommitCauses ?? null
  const inner = commits ? (commits[INNER] ?? 0) : null
  const internal = causes ? (causes[`${INNER}:internal`] ?? 0) : null
  return {
    frames: drag.frames,
    fps: drag.fps,
    p95: drag.p95,
    longFrames: drag.longFrames,
    longFrameMs: drag.longFrameMs,
    windowCommits: headers === null || shells === null ? null : headers + shells,
    nonMovingHeaders: headers,
    nonMovingShells: shells,
    inner,
    innerInternal: internal,
    innerProp: inner !== null && internal !== null ? inner - internal : null,
    host: commits ? (commits.CanvasFlowHost ?? 0) : null,
    canvasCommitCauses: causes,
  }
}

// ---------------------------------------------------------------- loading a replica

const TRIAL_FILE = /^r(\d+)-(baseline|spike)-(zoom-on|zoom-off|drag)\.(exit|log)$/

function findReplicaDirs(root) {
  const found = []
  const walk = directory => {
    let entries
    try {
      entries = fs.readdirSync(directory, { withFileTypes: true })
    } catch {
      return
    }
    if (entries.some(entry => TRIAL_FILE.test(entry.name))) {
      found.push(directory)
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        walk(path.join(directory, entry.name))
      }
    }
  }
  walk(root)
  return found
}

function loadLaunch(directory, round, side, scenario) {
  const prefix = path.join(directory, `r${round}-${side}-${scenario.id}`)
  const exit = readExit(`${prefix}.exit`)
  if (scenario.kind === 'zoom') {
    const sweep = readJson(path.join(prefix, 'canvas-zoom.json'))?.[scenario.key]
    const samples = sweep ? [zoomMetrics(sweep)] : []
    return exit === null && samples.length === 0 ? null : { round, exit, samples }
  }
  const timings = readJson(path.join(prefix, 'timings.json'))
  const samples = (timings?.results ?? []).map(dragMetrics)
  if (exit === null && samples.length === 0) {
    return null
  }
  return {
    round,
    exit,
    samples,
    gpu: timings?.gpu ?? null,
    busyMsPerFrame: readProfileBusyMs(path.join(prefix, 'drag.cpuprofile')),
  }
}

function loadReplica(directory, label) {
  const rounds = new Set()
  for (const name of fs.readdirSync(directory)) {
    const match = TRIAL_FILE.exec(name)
    if (match) {
      rounds.add(Number(match[1]))
    }
  }
  const sorted = [...rounds].sort((a, b) => a - b)
  const scenarios = {}
  for (const scenario of SCENARIOS) {
    scenarios[scenario.id] = {}
    for (const side of SIDES) {
      scenarios[scenario.id][side] = sorted
        .map(round => loadLaunch(directory, round, side, scenario))
        .filter(Boolean)
    }
  }
  return {
    label,
    directory,
    rounds: sorted,
    pair: readJson(path.join(directory, 'pair.json')),
    runner: readJson(path.join(directory, 'runner.json')),
    scenarios,
  }
}

// ---------------------------------------------------------------- checks

const result = (id, status, text, short) => ({ id, status, text, short })
const samplesOf = launches => launches.flatMap(launch => launch.samples)

function checkRuns(data) {
  const green = launches =>
    launches.filter(launch => launch.exit === 0 && launch.samples.length > 0).length
  const text = `spike ${green(data.spike)}/${data.spike.length}, baseline ${green(data.baseline)}/${data.baseline.length}`
  const short = `${green(data.spike)}/${data.spike.length}`
  if (data.spike.length === 0 || data.baseline.length === 0) {
    return result('runs', 'INCONCLUSIVE', `runs green: no runs of both sides (${text})`, short)
  }
  if (green(data.baseline) !== data.baseline.length) {
    return result('runs', 'INCONCLUSIVE', `runs green: the baseline failed a run (${text})`, short)
  }
  const status = green(data.spike) === data.spike.length ? 'PASS' : 'FAIL'
  return result('runs', status, `runs green: ${text}`, short)
}

/** Shared verdict of a timing check (experiment A, section 5). */
function timingVerdict({ meets, miss, band, budgetWidth }) {
  if (meets) {
    return 'PASS'
  }
  if (band === null || miss <= band || band > budgetWidth) {
    return 'INCONCLUSIVE'
  }
  return 'FAIL'
}

/** Medians per side over every sample, and the baseline's launch medians (one per launch). */
function timingInputs(data, key) {
  const spike = median(samplesOf(data.spike).map(sample => sample[key]))
  const baseline = median(samplesOf(data.baseline).map(sample => sample[key]))
  const launches = data.baseline
    .map(launch => median(launch.samples.map(sample => sample[key])))
    .filter(value => value !== null)
  return {
    spike,
    baseline,
    rawBand: launches.length >= 2 ? range(launches) : null,
    medianOfLaunches: median(launches),
  }
}

function checkFps(data) {
  const { spike, baseline, rawBand, medianOfLaunches } = timingInputs(data, 'fps')
  if (spike === null || baseline === null || baseline <= 0) {
    return result('fps', 'INCONCLUSIVE', 'median fps: no numbers on both sides', 'n/a')
  }
  const percent = (spike / baseline) * 100
  const band = rawBand === null || !medianOfLaunches ? null : (rawBand / medianOfLaunches) * 100
  const status = timingVerdict({
    meets: percent >= BUDGET.fpsPercent,
    miss: BUDGET.fpsPercent - percent,
    band,
    budgetWidth: BUDGET_WIDTH.fps,
  })
  return result(
    'fps',
    status,
    `median fps >= 95% of baseline: spike ${fmt(spike)} / baseline ${fmt(baseline)} = ${fmt(percent)}% (noise band ${fmt(band)}${band === null ? '' : '%'})`,
    `${fmt(percent)}% (band ${fmt(band)}${band === null ? '' : '%'})`,
  )
}

function checkP95(data) {
  const { spike, baseline, rawBand } = timingInputs(data, 'p95')
  if (spike === null || baseline === null) {
    return result(
      'p95',
      'INCONCLUSIVE',
      'median p95 frame interval: no numbers on both sides',
      'n/a',
    )
  }
  const delta = spike - baseline
  const status = timingVerdict({
    meets: delta <= BUDGET.p95Ms,
    miss: delta - BUDGET.p95Ms,
    band: rawBand,
    budgetWidth: BUDGET_WIDTH.p95,
  })
  return result(
    'p95',
    status,
    `median p95 frame interval <= baseline + 2 ms: ${fmt(spike)} - ${fmt(baseline)} = ${signed(delta)} ms (noise band ${fmt(rawBand)}${rawBand === null ? '' : ' ms'})`,
    `${signed(delta)} ms (band ${fmt(rawBand)})`,
  )
}

function checkLongFrames(data) {
  const { spike, baseline, rawBand } = timingInputs(data, 'longFrames')
  if (spike === null || baseline === null) {
    return result(
      'lof',
      'INCONCLUSIVE',
      'median long animation frames: no counts on both sides',
      'n/a',
    )
  }
  const status = timingVerdict({
    meets: spike <= baseline,
    miss: spike - baseline,
    band: rawBand,
    budgetWidth: BUDGET_WIDTH.longFrames,
  })
  return result(
    'lof',
    status,
    `median long animation frames <= baseline: ${fmt(spike)} vs ${fmt(baseline)} (noise band ${fmt(rawBand)})`,
    `${fmt(spike)} vs ${fmt(baseline)} (band ${fmt(rawBand)})`,
  )
}

/** Zero commits on the spike, experiment A's A6 rule. */
function zeroCommits(data, key) {
  const values = side => samplesOf(data[side]).map(sample => sample[key])
  const max = side => {
    const finite = values(side).filter(Number.isFinite)
    return finite.length ? Math.max(...finite) : null
  }
  const text = `spike max ${fmt(max('spike'), 0)} over ${values('spike').length} samples, baseline max ${fmt(max('baseline'), 0)} over ${values('baseline').length}`
  const short = `${fmt(max('spike'), 0)} (baseline ${fmt(max('baseline'), 0)})`
  if (values('spike').length === 0 || values('baseline').length === 0) {
    return { status: 'INCONCLUSIVE', text: `${text} (no samples on both sides)`, short }
  }
  if ([...values('spike'), ...values('baseline')].some(value => !Number.isFinite(value))) {
    return { status: 'INCONCLUSIVE', text: `${text} (a probe is missing)`, short }
  }
  if (max('baseline') > 0) {
    return { status: 'INCONCLUSIVE', text: `${text} (the baseline commits them too)`, short }
  }
  return { status: max('spike') > 0 ? 'FAIL' : 'PASS', text, short }
}

/** No more than the baseline, beyond the spread of the baseline launches' values. */
function noMoreCommits(data, key) {
  const { spike, baseline, rawBand } = timingInputs(data, key)
  if (spike === null || baseline === null) {
    return { status: 'INCONCLUSIVE', text: 'no numbers on both sides', short: 'n/a' }
  }
  const status = timingVerdict({
    meets: spike <= baseline,
    miss: spike - baseline,
    band: rawBand,
    budgetWidth: Number.POSITIVE_INFINITY,
  })
  return {
    status,
    text: `median ${signed(spike)} vs ${signed(baseline)} (noise band ${fmt(rawBand)})`,
    short: `${signed(spike)} vs ${signed(baseline)} (band ${fmt(rawBand)})`,
  }
}

const worse = statuses =>
  statuses.includes('FAIL')
    ? 'FAIL'
    : statuses.every(status => status === 'PASS')
      ? 'PASS'
      : 'INCONCLUSIVE'

function checkWindowCommits(data, scenario) {
  if (scenario.kind === 'drag') {
    const zero = zeroCommits(data, 'windowCommits')
    return result('win', zero.status, `commits of non-moving windows = 0: ${zero.text}`, zero.short)
  }
  const still = zeroCommits(data, 'staticWindowCommits')
  const terminals = noMoreCommits(data, 'terminalZoomDelta')
  return result(
    'win',
    worse([still.status, terminals.status]),
    `commits of windows without a terminal = 0: ${still.text} [${still.status}]; printing terminals' zoom-caused change of header commits per second (sweep minus rest) no more than the baseline's: ${terminals.text} [${terminals.status}]`,
    `${still.short}; terminals sweep − rest per s ${terminals.short}`,
  )
}

// ---------------------------------------------------------------- readout and information

function zoomInfo(scenario, data) {
  const lines = []
  const warnings = []
  const steps = median(samplesOf(data.baseline).map(sample => sample.frames)) ?? 540
  const per = (side, key) => samplesOf(data[side]).map(sample => sample[key])
  lines.push(
    `[INFO] readout ${scenario.title}: ${INNER} commits per sweep of ${fmt(steps, 0)} steps (expected about one per step on the baseline, at most ${READOUT_SPIKE_MAX} on the spike): baseline ${list(per('baseline', 'inner'))} (settled ${list(per('baseline', 'innerSettled'))}) -> spike ${list(per('spike', 'inner'))} (settled ${list(per('spike', 'innerSettled'))})`,
  )
  const others = side => {
    const totals = {}
    const samples = samplesOf(data[side])
    for (const sample of samples) {
      for (const [component, count] of Object.entries(sample.canvasCommitsSettled ?? {})) {
        if (component !== INNER) {
          totals[component] = [...(totals[component] ?? []), count]
        }
      }
    }
    const entries = Object.entries(totals).map(
      ([name, counts]) => `${name} ${fmt(median(counts), 0)}`,
    )
    return entries.length ? entries.join(', ') : 'none'
  }
  lines.push(
    `[INFO] ${scenario.title}: other canvas commits per sweep (settled, median): baseline ${others('baseline')} -> spike ${others('spike')}`,
  )
  const causes = side =>
    topCauses(
      samplesOf(data[side]).map(sample => sample.canvasCommitCauses),
      INNER,
    )
  lines.push(
    `[INFO] ${scenario.title}: changed inputs of ${INNER} commits (last 500 records, mean per sweep): baseline ${causes('baseline')}; spike ${causes('spike')}`,
  )
  const families = side => {
    const totals = {}
    const samples = samplesOf(data[side])
    for (const sample of samples) {
      for (const [family, count] of Object.entries(sample.windowCommitsByFamily ?? {})) {
        totals[family] = [...(totals[family] ?? []), count]
      }
    }
    const entries = Object.entries(totals).map(([name, counts]) => `${name} ${list(counts)}`)
    return entries.length ? entries.join('; ') : 'none'
  }
  const windowCauses = side =>
    topCauses(samplesOf(data[side]).map(sample => sample.windowCommitCauses))
  lines.push(
    `[INFO] ${scenario.title}: window commits per sweep by family (settled; during the sweep ${list(per('baseline', 'windowCommitsDuring'))} -> ${list(per('spike', 'windowCommitsDuring'))}): baseline ${families('baseline')} [${windowCauses('baseline')}]; spike ${families('spike')} [${windowCauses('spike')}]`,
  )
  lines.push(
    `[INFO] ${scenario.title}: terminal header commits per second, camera at rest -> during the sweep: baseline ${fmt(median(per('baseline', 'terminalCommitsPerSecondIdle')))} -> ${fmt(median(per('baseline', 'terminalCommitsPerSecondSweep')))}; spike ${fmt(median(per('spike', 'terminalCommitsPerSecondIdle')))} -> ${fmt(median(per('spike', 'terminalCommitsPerSecondSweep')))} (the 2 s at rest hold about 15 commits); sweep with the 600 ms after it, minus rest, per launch: baseline ${
      per('baseline', 'terminalZoomDelta')
        .map(value => signed(value))
        .join(', ') || 'none'
    }; spike ${
      per('spike', 'terminalZoomDelta')
        .map(value => signed(value))
        .join(', ') || 'none'
    }`,
  )
  const nodeCauses = side =>
    topCauses(
      samplesOf(data[side]).map(sample => sample.windowNodeCommitCauses),
      null,
      4,
    )
  lines.push(
    `[INFO] ${scenario.title}: changed props of window node commits (last 500 probe records, mean per sweep): baseline ${nodeCauses('baseline')}; spike ${nodeCauses('spike')}`,
  )
  lines.push(
    `[INFO] ${scenario.title}: long frame ms per sweep ${fmt(median(per('baseline', 'longFrameMs')), 0)} -> ${fmt(median(per('spike', 'longFrameMs')), 0)}; frame intervals over 220 ms per sweep ${fmt(median(per('baseline', 'over220ms')), 0)} -> ${fmt(median(per('spike', 'over220ms')), 0)} (a pause that long lets the spike commit mid-sweep)`,
  )
  const spikeSettled = per('spike', 'innerSettled').filter(Number.isFinite)
  if (spikeSettled.some(value => value > READOUT_SPIKE_MAX)) {
    warnings.push(
      `[WARN] readout ${scenario.title}: a spike sweep has more than ${READOUT_SPIKE_MAX} ${INNER} commits (settled: ${list(spikeSettled)})`,
    )
  }
  const baselineInner = median(per('baseline', 'inner'))
  if (baselineInner !== null && baselineInner < steps / 2) {
    warnings.push(
      `[WARN] readout ${scenario.title}: the baseline commits ${fmt(baselineInner, 0)} times in ${fmt(steps, 0)} steps, not about once per step`,
    )
  }
  return { lines, warnings }
}

function dragInfo(scenario, data) {
  const lines = []
  const split = side => {
    const samples = samplesOf(data[side])
    const props = topCauses(
      samples.map(sample =>
        Object.fromEntries(
          Object.entries(sample.canvasCommitCauses ?? {}).filter(
            ([key]) => key !== `${INNER}:internal`,
          ),
        ),
      ),
      INNER,
    )
    return `total ${fmt(median(samples.map(sample => sample.inner)), 0)}, internal ${fmt(median(samples.map(sample => sample.innerInternal)), 0)}, prop-driven ${fmt(median(samples.map(sample => sample.innerProp)), 0)} [${props}], host ${fmt(median(samples.map(sample => sample.host)), 0)}`
  }
  const frames = median(samplesOf(data.baseline).map(sample => sample.frames)) ?? 240
  lines.push(
    `[INFO] readout ${scenario.title}: ${INNER} commits per ${fmt(frames, 0)}-frame drag (median): baseline ${split('baseline')} -> spike ${split('spike')}`,
  )
  const busy = side => median(data[side].map(launch => launch.busyMsPerFrame))
  lines.push(
    `[INFO] ${scenario.title}: JS busy ms per frame (profiled drag, median of launches): baseline ${fmt(busy('baseline'))}, spike ${fmt(busy('spike'))}`,
  )
  const longMs = side => median(samplesOf(data[side]).map(sample => sample.longFrameMs))
  lines.push(
    `[INFO] ${scenario.title}: long frame ms per drag (median) ${fmt(longMs('baseline'), 0)} -> ${fmt(longMs('spike'), 0)}`,
  )
  return { lines, warnings: [] }
}

/** One verdict from several statuses: any FAIL fails, all PASS passes, anything else is open. */
const experimentVerdict = statuses =>
  statuses.includes('FAIL')
    ? 'FAIL'
    : statuses.length > 0 && statuses.every(status => status === 'PASS')
      ? 'PASS'
      : 'INCONCLUSIVE'

/** The same check over several replicas: PASS only if all PASS, FAIL only if some FAIL and none PASS. */
function combineStatuses(statuses) {
  if (statuses.length > 0 && statuses.every(status => status === 'PASS')) {
    return 'PASS'
  }
  if (statuses.includes('PASS')) {
    return 'INCONCLUSIVE'
  }
  return statuses.includes('FAIL') ? 'FAIL' : 'INCONCLUSIVE'
}

function summarizeReplica(replica) {
  const scenarios = SCENARIOS.map(scenario => {
    const data = replica.scenarios[scenario.id]
    const checks = [
      checkRuns(data),
      checkFps(data),
      checkP95(data),
      checkLongFrames(data),
      checkWindowCommits(data, scenario),
    ]
    const info = scenario.kind === 'zoom' ? zoomInfo(scenario, data) : dragInfo(scenario, data)
    return { scenario, checks, info, verdict: experimentVerdict(checks.map(check => check.status)) }
  })
  const gpu =
    replica.scenarios.drag.baseline.find(launch => launch.gpu)?.gpu ??
    replica.scenarios.drag.spike.find(launch => launch.gpu)?.gpu ??
    null
  const gpuText = gpu
    ? `gpu_compositing=${gpu.gpu_compositing ?? 'n/a'} webgl=${gpu.webgl ?? 'n/a'}`
    : 'n/a'
  const header = `Experiment 647-S8 (#776 PR 2) replica ${replica.label}  base ${sha(replica.pair?.base)}  baseline ${sha(replica.pair?.baseline)}  spike ${sha(replica.pair?.spike)}  rounds ${replica.rounds.length}  gpu ${gpuText}`
  const verdict = experimentVerdict(
    scenarios.flatMap(entry => entry.checks.map(check => check.status)),
  )
  const lines = [header]
  for (const entry of scenarios) {
    lines.push(`-- ${entry.scenario.title}: ${entry.verdict}`)
    lines.push(
      ...entry.checks.map(
        check => `[${check.status}] ${entry.scenario.id} ${check.id} ${check.text}`,
      ),
    )
    lines.push(...entry.info.lines, ...entry.info.warnings)
  }
  lines.push(`VERDICT ${replica.label}: ${verdict}`)
  return { replica, scenarios, verdict, header, lines, gpu }
}

// ---------------------------------------------------------------- output

const checkOf = (summary, scenarioId, checkId) =>
  summary.scenarios
    .find(entry => entry.scenario.id === scenarioId)
    .checks.find(check => check.id === checkId)

function readoutCell(summary, scenario) {
  const data = summary.replica.scenarios[scenario.id]
  const key = scenario.kind === 'zoom' ? 'innerSettled' : 'inner'
  const value = side => median(samplesOf(data[side]).map(sample => sample[key]))
  return `${fmt(value('baseline'), 0)} → ${fmt(value('spike'), 0)}`
}

function markdownTable(summaries, combined) {
  const head = `| Scenario | Check | ${summaries.map(entry => entry.replica.label).join(' | ')} |${combined ? ' Result |' : ''}`
  const rule = `| --- | --- |${summaries.map(() => ' --- |').join('')}${combined ? ' --- |' : ''}`
  const rows = []
  for (const scenario of SCENARIOS) {
    for (const id of CHECKS) {
      const cells = summaries.map(entry => {
        const check = checkOf(entry, scenario.id, id)
        return `${check.status}: ${check.short}`
      })
      const total = combined
        ? ` ${combineStatuses(summaries.map(entry => checkOf(entry, scenario.id, id).status))} |`
        : ''
      rows.push(`| ${scenario.title} | ${CHECK_TITLES[id]} | ${cells.join(' | ')} |${total}`)
    }
    const what =
      scenario.kind === 'zoom'
        ? `readout: \`${INNER}\` commits per sweep, settled (baseline → spike)`
        : `readout: \`${INNER}\` commits per drag (baseline → spike)`
    rows.push(
      `| ${scenario.title} | ${what} | ${summaries.map(entry => readoutCell(entry, scenario)).join(' | ')} |${combined ? ' |' : ''}`,
    )
  }
  return [head, rule, ...rows].join('\n')
}

function toJson(summary) {
  const { replica } = summary
  return {
    label: replica.label,
    pair: replica.pair,
    runner: replica.runner,
    rounds: replica.rounds,
    gpu: summary.gpu,
    verdict: summary.verdict,
    scenarios: summary.scenarios.map(entry => ({
      id: entry.scenario.id,
      verdict: entry.verdict,
      checks: entry.checks,
      info: [...entry.info.lines, ...entry.info.warnings],
    })),
    data: replica.scenarios,
  }
}

function replicaSection(summary) {
  const notes = summary.scenarios
    .flatMap(entry => [...entry.info.lines, ...entry.info.warnings])
    .map(line => `- ${line}`)
    .join('\n')
  return `### ${summary.header}\n\n${markdownTable([summary], false)}\n\n${notes}\n\n**VERDICT ${summary.replica.label}: ${summary.verdict}**`
}

function main() {
  const args = process.argv.slice(2)
  const combined = args[0] === '--combined'
  const rest = combined ? args.slice(1) : args
  let outDir = null
  const inputs = []
  for (let index = 0; index < rest.length; index++) {
    if (rest[index] === '--out') {
      outDir = rest[++index]
    } else {
      inputs.push(rest[index])
    }
  }
  if (inputs.length === 0) {
    printError('usage: summarize.mjs <replica-dir> | --combined [--out <dir>] <dir>...')
    process.exit(2)
  }
  if (!combined && inputs.length !== 1) {
    printError('a single replica takes one directory; use --combined for several')
    process.exit(2)
  }

  const directories = inputs
    .filter(input => fs.existsSync(input) && fs.statSync(input).isDirectory())
    .flatMap(input => findReplicaDirs(input))
  if (directories.length === 0) {
    printError('::error::no trial files found under ' + inputs.join(', '))
    process.exit(1)
  }
  const used = new Map()
  const replicas = directories.map(directory => {
    const attempt = /attempt-(\d+)/.exec(directory)
    let label = path.basename(directory) + (attempt ? `@a${attempt[1]}` : '')
    const seen = used.get(label) ?? 0
    used.set(label, seen + 1)
    if (seen > 0) {
      label += `#${seen + 1}`
    }
    return loadReplica(directory, label)
  })
  const summaries = replicas.map(summarizeReplica)

  for (const summary of summaries) {
    print(summary.lines.join('\n'))
    print('')
    if (!combined) {
      const target = summary.replica.directory
      fs.writeFileSync(
        path.join(target, 'summary.json'),
        JSON.stringify(toJson(summary), null, 2) + '\n',
      )
      fs.writeFileSync(path.join(target, 'summary.md'), replicaSection(summary) + '\n')
    }
  }
  if (!combined) {
    return
  }

  const perCheck = SCENARIOS.flatMap(scenario =>
    CHECKS.map(id => {
      const statuses = summaries.map(entry => checkOf(entry, scenario.id, id).status)
      return { scenario: scenario.id, id, status: combineStatuses(statuses), statuses }
    }),
  )
  const verdict = experimentVerdict(perCheck.map(check => check.status))
  print(`Combined (replicas: ${summaries.map(entry => entry.replica.label).join(', ')})`)
  for (const scenario of SCENARIOS) {
    const checks = perCheck.filter(check => check.scenario === scenario.id)
    print(`-- ${scenario.title}: ${experimentVerdict(checks.map(check => check.status))}`)
    for (const check of checks) {
      print(
        `[${check.status}] ${scenario.id} ${check.id}  per replica: ${check.statuses.join(', ')}`,
      )
    }
  }
  print(`VERDICT combined: ${verdict}`)
  const table = markdownTable(summaries, true)
  print('\n' + table)

  const target = outDir ?? path.dirname(path.resolve(inputs[0]))
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(
    path.join(target, 'summary-all.json'),
    JSON.stringify({ verdict, perCheck, replicas: summaries.map(toJson) }, null, 2) + '\n',
  )
  fs.writeFileSync(
    path.join(target, 'summary-all.md'),
    `## Experiment 647-S8 (#776 PR 2, Decision 6 of #647): ${verdict}\n\n${table}\n\n${summaries.map(replicaSection).join('\n\n')}\n`,
  )
  if (verdict === 'PASS') {
    print(`::notice::Experiment 647-S8: PASS`)
  } else {
    print(`::error::Experiment 647-S8: ${verdict}`)
    process.exitCode = 1
  }
}

main()
