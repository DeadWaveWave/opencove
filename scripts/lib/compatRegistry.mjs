// Version arithmetic and registry validation for the compatibility expiry check. Expiry is
// computed only from `package.json` and the registry, so a commit always gives the same verdict.

export const COMPAT_KINDS = [
  'user-data',
  'machine-residue',
  'peer-version',
  'wire',
  'third-party',
  'kill-switch',
]

// `dataBefore` waits for the owner to raise the floor, so only data kinds may use it; every other
// kind is bound by `until` and its three-minor horizon.
const DATA_BEFORE_KINDS = ['user-data', 'machine-residue']

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

// `lastProducer` is the last released version that still produced the old state: a tag of this
// repository, or for a `third-party` entry the tool and its version. The third form is for what no
// released version proves, and says why.
const RELEASE_TAG_PATTERN = /^v(\d+\.\d+\.\d+)(?:-nightly\.\d{8}\.\d+)?$/
const TOOL_VERSION_PATTERN = /^[A-Z][\w.-]*(?: [A-Z][\w.-]*)* \d+(?:\.\d+)+$/
const UNPROVEN_PATTERN = /^unproven: (\S.*)$/

/** The x.y.z of the release that the last producer names, or `undefined`. */
function lastProducerVersion(entry) {
  return RELEASE_TAG_PATTERN.exec(entry.lastProducer)?.[1]
}

/** Why the last producer of `entry` is unproven, or `null` when it names a version. */
export function unprovenReason(entry) {
  return UNPROVEN_PATTERN.exec(entry.lastProducer)?.[1] ?? null
}

export function parseVersion(value) {
  const match = typeof value === 'string' ? VERSION_PATTERN.exec(value) : null
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

export function compareVersions(left, right) {
  const a = parseVersion(left)
  const b = parseVersion(right)
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) {
      return a[index] < b[index] ? -1 : 1
    }
  }
  return 0
}

export function nextMinorVersion(version, count = 1) {
  const [major, minor] = parseVersion(version)
  return `${major}.${minor + count}.0`
}

// A release works with peers of its own minor version and of this many minor versions before it.
export const PEER_MINOR_DISTANCE = 2

/** The oldest peer that a release of `version` works with; null when its major is too young. */
export function oldestPeerOf(version) {
  const [major, minor] = parseVersion(version)
  return minor < PEER_MINOR_DISTANCE ? null : `${major}.${minor - PEER_MINOR_DISTANCE}.0`
}

/**
 * Rule g. A release must name exactly the peer the policy gives it. Between two releases the
 * number may already be the next minor release's, because the paths for older peers are deleted
 * before `package.json` changes; anything older or newer than those two is a mistake.
 */
export function findPeerSupportIssues({ peerSupport, packageVersion, release }) {
  const issue = message => [{ rule: 'peer-support', message }]
  const oldest = peerSupport?.oldest
  if (parseVersion(oldest) === null || !isFilled(peerSupport.decidedIn)) {
    return issue(
      `The registry needs \`peerSupport\` with \`oldest\`, a version like "0.6.0" (got ${JSON.stringify(oldest)}), and \`decidedIn\`.`,
    )
  }
  const judged = release ?? packageVersion
  const lowest = oldestPeerOf(judged)
  const highest = release ? lowest : oldestPeerOf(nextMinorVersion(packageVersion))
  if (lowest === null || highest === null) {
    return issue(
      `The rule counts minor versions and ${judged} has fewer than ${PEER_MINOR_DISTANCE} before it (or its next minor has): decide which peers it works with and extend the rule.`,
    )
  }
  if (compareVersions(oldest, lowest) >= 0 && compareVersions(oldest, highest) <= 0) {
    return []
  }
  return issue(
    release
      ? `peerSupport.oldest is ${oldest}, but release ${release} works with ${lowest} and later: set ${lowest}.`
      : `peerSupport.oldest is ${oldest}, but after ${packageVersion} it must be ${lowest}, or ${highest} once the paths for older peers are deleted.`,
  )
}

// A far-future `until` would silence an entry, so it may reach at most this many minors ahead.
export const MAX_UNTIL_MINOR_DISTANCE = 3

function isFilled(value) {
  return typeof value === 'string' && value.trim().length > 0
}

function checkVersionField(issues, rule, where, value, id) {
  if (parseVersion(value) === null) {
    issues.push({
      rule,
      id,
      message: `${where} must be a version like "0.7.0" (got ${JSON.stringify(value)}).`,
    })
    return false
  }
  return true
}

// The registry is judged by the version in the same commit: a path whose old state the current
// release still produces is live code, not a compatibility path.
function lastProducerProblem(entry, baseVersion) {
  const value = entry.lastProducer
  if (UNPROVEN_PATTERN.test(value)) {
    return null
  }
  if (entry.kind === 'third-party') {
    return TOOL_VERSION_PATTERN.test(value)
      ? null
      : `must be an external tool and its version like "Pi 0.80.3", or "unproven: <why>"`
  }
  const release = lastProducerVersion(entry)
  if (parseVersion(release) === null) {
    return `must be a release tag like "v0.4.0", or "unproven: <why>"`
  }
  return compareVersions(release, baseVersion) < 0
    ? null
    : `names the current release or a later one (${baseVersion}): code whose old state that version still produces is not a compatibility path; when only an unreleased change ended it, write "unproven: <why>"`
}

// Shape of the registry (rule d). Returns the entries that are well-formed enough to evaluate.
export function validateRegistry(registry, issues, baseVersion) {
  const support = registry?.upgradeSupport
  const entries = registry?.entries
  if (!support || typeof support !== 'object' || !entries || typeof entries !== 'object') {
    issues.push({
      rule: 'registry-shape',
      message: 'The registry needs an `upgradeSupport` object and an `entries` object.',
    })
    return { support: null, entries: {} }
  }
  const supportOk =
    checkVersionField(issues, 'invalid-version', 'upgradeSupport.floor', support.floor) &&
    checkVersionField(issues, 'invalid-version', 'upgradeSupport.reviewBy', support.reviewBy)
  if (!isFilled(support.decidedIn)) {
    issues.push({ rule: 'missing-field', message: 'upgradeSupport.decidedIn is missing or empty.' })
  }
  if (supportOk && compareVersions(support.floor, support.reviewBy) >= 0) {
    issues.push({
      rule: 'invalid-version',
      message: `upgradeSupport.floor ${support.floor} must be lower than reviewBy ${support.reviewBy}.`,
    })
  }

  const valid = {}
  for (const [id, entry] of Object.entries(entries)) {
    const where = `entry \`${id}\``
    let ok = true
    if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
      issues.push({ rule: 'invalid-id', id, message: `${where} is not a lowercase kebab-case id.` })
      ok = false
    }
    if (!COMPAT_KINDS.includes(entry?.kind)) {
      issues.push({
        rule: 'invalid-kind',
        id,
        message: `${where} has kind ${JSON.stringify(entry?.kind)}; use one of ${COMPAT_KINDS.join(', ')}.`,
      })
      ok = false
    }
    for (const field of ['reason', 'decidedIn', 'lastProducer']) {
      if (!isFilled(entry?.[field])) {
        issues.push({
          rule: 'missing-field',
          id,
          message: `${where} has a missing or empty \`${field}\`.`,
        })
        ok = false
      }
    }
    const producerProblem = isFilled(entry?.lastProducer)
      ? lastProducerProblem(entry, baseVersion)
      : null
    if (producerProblem) {
      issues.push({
        rule: 'invalid-last-producer',
        id,
        message: `${where} \`lastProducer\` ${JSON.stringify(entry.lastProducer)} ${producerProblem}.`,
      })
      ok = false
    }
    const expires = entry?.expires
    const keys = expires && typeof expires === 'object' ? Object.keys(expires) : []
    if (keys.length !== 1 || !['until', 'dataBefore'].includes(keys[0])) {
      issues.push({
        rule: 'invalid-expiry',
        id,
        message: `${where} needs \`expires\` with exactly one of \`until\` or \`dataBefore\`; "never" is not allowed.`,
      })
      ok = false
    } else if (
      !checkVersionField(
        issues,
        'invalid-version',
        `${where} expires.${keys[0]}`,
        expires[keys[0]],
        id,
      )
    ) {
      ok = false
    }
    if (ok && expires.dataBefore !== undefined && !DATA_BEFORE_KINDS.includes(entry.kind)) {
      issues.push({
        rule: 'invalid-expiry',
        id,
        message: `${where} uses \`dataBefore\`, which only \`${DATA_BEFORE_KINDS.join('` and `')}\` entries may use; a ${entry.kind} entry needs \`until\`.`,
      })
      ok = false
    }
    // The floor names the oldest version whose data still upgrades, so data of the last producer
    // itself is only out of support once the floor is above it. A nightly counts as its release.
    const produced = ok && expires.dataBefore !== undefined ? lastProducerVersion(entry) : undefined
    if (produced !== undefined && compareVersions(expires.dataBefore, produced) <= 0) {
      issues.push({
        rule: 'invalid-expiry',
        id,
        message: `${where} covers data written before ${expires.dataBefore}, which must be later than its last producer ${entry.lastProducer}: an upgrade floor of ${expires.dataBefore} would expire the path while data that version wrote is still supported.`,
      })
      ok = false
    }
    if (ok && expires.until !== undefined) {
      const latest = nextMinorVersion(baseVersion, MAX_UNTIL_MINOR_DISTANCE)
      if (compareVersions(expires.until, latest) > 0) {
        issues.push({
          rule: 'invalid-expiry',
          id,
          message: `${where} expires at ${expires.until}, more than ${MAX_UNTIL_MINOR_DISTANCE} minor versions after ${baseVersion} (latest allowed ${latest}).`,
        })
        ok = false
      }
    }
    if (ok) {
      valid[id] = entry
    }
  }
  return { support: supportOk ? support : null, entries: valid }
}

// Expiry (rule a). `current` is the evaluated package version; `dataBefore` is judged against the floor.
export function findExpired({ support, entries, current }) {
  const issues = []
  if (support && compareVersions(current, support.reviewBy) >= 0) {
    issues.push({
      rule: 'expired',
      message: `upgradeSupport.reviewBy ${support.reviewBy} has been reached at ${current}: review the floor ${support.floor} and set a new reviewBy.`,
    })
  }
  for (const [id, entry] of Object.entries(entries)) {
    const { until, dataBefore } = entry.expires
    if (until !== undefined && compareVersions(current, until) >= 0) {
      issues.push({
        rule: 'expired',
        id,
        message: `entry \`${id}\` expires at ${until} and the version is ${current}: delete the path or renew the entry with a new reason and \`decidedIn\`.`,
      })
    }
    if (dataBefore !== undefined && support && compareVersions(support.floor, dataBefore) >= 0) {
      issues.push({
        rule: 'expired',
        id,
        message: `entry \`${id}\` covers data written before ${dataBefore} but the upgrade floor is ${support.floor}: delete the path or renew the entry.`,
      })
    }
  }
  return issues
}
