import path from 'node:path'
import type { CliIo } from './io'
import { CliError, usage } from './errors'
export interface Connection {
  endpoint: string
  token: string
  /** What the connection file of the profile names, or null; absent for an address. */
  profileWorkerVersion?: string | null
}
export async function resolveConnection(
  options: Record<string, unknown>,
  io: CliIo,
): Promise<Connection> {
  if (options.endpoint !== undefined && !options.token && io.env.OPENCOVE_CONTROL_TOKEN) {
    usage(
      'An explicit endpoint requires a paired token.',
      'Use --endpoint <url> --token <token>, or omit both to use the OpenCove terminal connection.',
    )
  }
  const endpoint = options.endpoint ?? io.env.OPENCOVE_CONTROL_URL
  const token =
    options.token ??
    (options.endpoint === undefined && io.env.OPENCOVE_CONTROL_URL
      ? io.env.OPENCOVE_CONTROL_TOKEN
      : undefined)
  if (endpoint !== undefined) {
    if (!token) {
      usage('Missing connection token', 'Use --token <token>')
    }
    let url: URL
    try {
      url = new URL(String(endpoint).includes('://') ? String(endpoint) : `http://${endpoint}`)
    } catch {
      usage('Invalid endpoint')
    }
    if (!['http:', 'https:'].includes(url.protocol)) {
      usage('Endpoint must use HTTP or HTTPS')
    }
    return { endpoint: url.origin, token: String(token) }
  }
  const profile = resolveProfile(options, io)
  const candidates = profile === undefined ? [] : await readLiveProfile(profile, options, io)
  if (candidates.length > 1) {
    throw new CliError(
      'context.ambiguous',
      6,
      'Multiple live control surfaces found',
      'Use --user-data <dir>',
      candidates.map(({ userData, pid, startedBy, port }) => ({ userData, pid, startedBy, port })),
    )
  }
  if (!candidates.length) {
    // Read only to tell the user where a Worker does run; never connected to.
    const running = (
      await Promise.all(
        (io.defaultProfiles?.().others ?? [])
          .filter(other => other !== profile)
          .map(other => readLiveProfile(other, options, io)),
      )
    )
      .flat()
      .map(({ userData, pid, startedBy }) => ({ userData, pid, startedBy }))
    throw new CliError(
      'context.unreachable',
      3,
      profile === undefined
        ? 'OpenCove is not running for this profile.'
        : `OpenCove is not running for profile ${profile}.`,
      running.length
        ? [...new Set(running.map(({ userData }) => userData))]
            .map(
              userData =>
                `A Worker is running for ${userData}. Pass --user-data "${userData}" to use it.`,
            )
            .join(' ')
        : 'Start the OpenCove app, or start a Worker with the next command. Use --user-data <dir> to target another profile.',
      { profiles: profile === undefined ? [] : [profile], running },
      undefined,
      running.length ? undefined : ['opencove worker start'],
    )
  }
  return candidates[0]
}
/** `--user-data`, then `OPENCOVE_USER_DATA_DIR`, then the channel's default profile. */
export function resolveProfile(options: Record<string, unknown>, io: CliIo): string | undefined {
  const explicit = options['user-data'] ?? io.env.OPENCOVE_USER_DATA_DIR
  return explicit !== undefined ? String(explicit) : io.defaultProfiles?.().primary
}
type LiveCandidate = Connection & { userData: string; pid: number; startedBy: string; port: number }
async function readLiveProfile(
  userData: string,
  options: Record<string, unknown>,
  io: CliIo,
): Promise<LiveCandidate[]> {
  const candidates: LiveCandidate[] = []
  await Promise.all(
    ['control-surface.json', 'worker-control-surface.json'].map(async name => {
      try {
        const value = JSON.parse(await io.readTextFile(path.join(userData, name)))
        if (
          value.version !== 1 ||
          typeof value.hostname !== 'string' ||
          !value.hostname ||
          typeof value.token !== 'string' ||
          !value.token ||
          !Number.isInteger(value.port) ||
          value.port <= 0 ||
          value.port > 65535 ||
          !Number.isInteger(value.pid) ||
          value.pid <= 0 ||
          !Number.isFinite(Date.parse(value.createdAt)) ||
          !io.isProcessAlive?.(value.pid)
        ) {
          return
        }
        candidates.push({
          endpoint: `http://${value.hostname}:${value.port}`,
          token: String(options.token ?? value.token),
          profileWorkerVersion: typeof value.appVersion === 'string' ? value.appVersion : null,
          userData,
          pid: value.pid,
          startedBy: value.startedBy ?? 'unknown',
          port: value.port,
        })
      } catch {
        /* Missing, invalid and stale connection files are not live candidates. */
      }
    }),
  )
  return candidates
}
