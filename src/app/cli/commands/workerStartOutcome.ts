import type { WorkerReadyLine } from '../../../shared/contracts/dto/worker'
import type { CommandContext } from '../core/command'
import { resolveProfile } from '../core/context'
import { CliError } from '../core/errors'
import { commandLine } from '../core/shellWord'

/** The options of `worker start` that only a Worker which starts can take over. */
export const WORKER_LAUNCH_OPTIONS = [
  'hostname',
  'advertise-hostname',
  'port',
  'token',
  'web-ui-password',
  'web-ui-password-hash',
  'approve-root',
] as const

type ReadyLine = Partial<WorkerReadyLine> | null

function parseReadyLine(line: string): ReadyLine {
  try {
    return JSON.parse(line) as ReadyLine
  } catch {
    return null
  }
}

/**
 * Reads the first line of a Worker's output; a Worker that runs for days prints more after it.
 * `add` and `end` return what may be shown: all but the line about a Worker that already runs,
 * which holds the token of that Worker.
 */
export function readWorkerOutput() {
  let held: string | null = ''
  let ready: ReadyLine = null
  const settle = (line: string, rest: string): string => {
    held = null
    ready = parseReadyLine(line)
    return ready?.alreadyRunning === true ? rest : line + rest
  }
  return {
    add(chunk: string): string {
      if (held === null) {
        return chunk
      }
      held += chunk
      const end = held.indexOf('\n')
      return end === -1 ? '' : settle(held.slice(0, end + 1), held.slice(end + 1))
    },
    end: (): string => (held ? settle(held, '') : ''),
    ready: () => ready,
  }
}

/**
 * The options that the running Worker may not have. Its connection proves the port, the token and
 * the address it gives to others, but not the address it listens on.
 */
function optionsNotApplied(options: CommandContext['options'], ready: WorkerReadyLine): string[] {
  const proven: Partial<Record<(typeof WORKER_LAUNCH_OPTIONS)[number], unknown>> = {
    port: ready.port,
    token: ready.token,
    'advertise-hostname': ready.hostname,
  }
  return WORKER_LAUNCH_OPTIONS.filter(
    key => options[key] !== undefined && options[key] !== proven[key],
  ).map(key => `--${key}`)
}

/**
 * What `worker start` answers once the process it started has ended well: that Worker has stopped,
 * or another one already runs for the profile. The second is success as long as nothing else was
 * asked for, like every write whose state is already there; an option that the running Worker does
 * not have is a conflict.
 */
export function workerStartOutcome(ctx: CommandContext, line: ReadyLine) {
  if (line?.alreadyRunning !== true) {
    return { status: 'stopped' }
  }
  const ready = line as WorkerReadyLine
  const running = {
    status: 'running',
    started: false,
    reason: 'already_running',
    worker: {
      pid: ready.pid,
      hostname: ready.hostname,
      port: ready.port,
      userDataPath: resolveProfile(ctx.options, ctx.io),
      startedBy: ready.startedBy,
      appVersion: ready.appVersion,
      createdAt: ready.createdAt,
    },
  }
  const notApplied = optionsNotApplied(ctx.options, ready)
  if (!notApplied.length) {
    return running
  }
  const profile = ctx.options['user-data']
  throw new CliError(
    'worker.already_running',
    1,
    `A Worker already runs for this profile (pid ${ready.pid}), so ${notApplied.join(', ')} could not be applied. Nothing was started.`,
    'Use the running Worker as it is, or stop it first and start it again with these options.',
    { ...running, notApplied },
    undefined,
    [
      commandLine(
        'opencove',
        'worker',
        'status',
        ...(profile === undefined ? [] : ['--user-data', String(profile)]),
      ),
    ],
  )
}
