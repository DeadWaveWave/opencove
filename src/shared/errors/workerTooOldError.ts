export const WORKER_TOO_OLD_REASON = 'worker_too_old'

export interface WorkerTooOldDetails {
  /** The name or the address of the Worker; null for the one on this computer. */
  worker: string | null
  /** Null when it does not say which version it runs. */
  workerVersion: string | null
  ownVersion: string
  oldestVersion: string
}

/** The versions of a refusal, or null for every other error. */
export function readWorkerTooOld(error: unknown): WorkerTooOldDetails | null {
  const { code, details } = (error ?? {}) as { code?: unknown; details?: unknown }
  if (code !== 'common.protocol_incompatible' || !details || typeof details !== 'object') {
    return null
  }
  const { reason, worker, workerVersion, ownVersion, oldestVersion } = details as Record<
    string,
    unknown
  >
  return reason === WORKER_TOO_OLD_REASON &&
    (worker === null || typeof worker === 'string') &&
    typeof ownVersion === 'string' &&
    typeof oldestVersion === 'string'
    ? {
        worker,
        workerVersion: typeof workerVersion === 'string' ? workerVersion : null,
        ownVersion,
        oldestVersion,
      }
    : null
}

/** The English text; the app translates the same details (`translateWorkerTooOld`). */
export function workerTooOldMessage(error: unknown): string | undefined {
  const refusal = readWorkerTooOld(error)
  if (!refusal) {
    return undefined
  }
  const { worker, workerVersion, ownVersion, oldestVersion } = refusal
  const name = worker === null ? 'The Worker on this computer' : `The Worker ${worker}`
  return [
    workerVersion
      ? `${name} runs OpenCove ${workerVersion}.`
      : `${name} does not say which version of OpenCove it runs, so it is an old one.`,
    `This is OpenCove ${ownVersion}, which works with ${oldestVersion} and later, so it gave that Worker no work.`,
    'Sessions that run there go on, but you can reach them again only after that Worker is updated, or with the older app.',
    worker === null
      ? `To update it, stop it (run opencove worker stop, or quit the app that started it) and start OpenCove ${ownVersion} again; this ends the programs that run in it.`
      : `To update it, install OpenCove ${ownVersion} where it runs and restart it; this ends the programs that run in it.`,
  ].join(' ')
}

/** The text in the language of `translate`. */
export function translateWorkerTooOld(
  refusal: WorkerTooOldDetails,
  translate: (key: string, values?: Record<string, string>) => string,
): string {
  const { worker, ownVersion, oldestVersion } = refusal
  const workerVersion = refusal.workerVersion ?? translate('messages.workerVersionUnknown')
  return worker === null
    ? translate('messages.workerTooOldHere', { workerVersion, ownVersion, oldestVersion })
    : translate('messages.workerTooOld', { worker, workerVersion, ownVersion, oldestVersion })
}
