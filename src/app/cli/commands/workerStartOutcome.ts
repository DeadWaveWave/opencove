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

function readyLine(line: string): Partial<WorkerReadyLine> | null {
  try {
    return JSON.parse(line) as Partial<WorkerReadyLine> | null
  } catch {
    return null
  }
}

/** Keeps the first line of a stream; a Worker that runs for days prints more after it. */
export function firstLineOf() {
  let text = ''
  let whole = false
  return {
    add(chunk: string) {
      if (whole) {
        return
      }
      text += chunk
      const end = text.indexOf('\n')
      if (end !== -1) {
        text = text.slice(0, end)
        whole = true
      }
    },
    read: () => text,
  }
}

/**
 * What `worker start` answers once the process it started has ended well: that Worker has stopped,
 * or another one already runs for the profile. The second is success as long as nothing else was
 * asked for, like every write whose state is already there; an option that the running Worker did
 * not take is a conflict. The line holds the Worker's token, which no answer repeats.
 */
export function workerStartOutcome(ctx: CommandContext, line: string) {
  const ready = readyLine(line)
  if (ready?.alreadyRunning !== true) {
    return { status: 'stopped' }
  }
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
  const notApplied = WORKER_LAUNCH_OPTIONS.filter(key => ctx.options[key] !== undefined).map(
    key => `--${key}`,
  )
  if (!notApplied.length) {
    return running
  }
  const profile = ctx.options['user-data']
  throw new CliError(
    'worker.already_running',
    1,
    `A Worker already runs for this profile (pid ${ready.pid}), so ${notApplied.join(', ')} ${notApplied.length === 1 ? 'was' : 'were'} not applied. Nothing was started.`,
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
