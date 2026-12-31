export const WORKER_TOO_OLD_REASON = 'worker_too_old'

export interface WorkerTooOldDetails {
  /** The name or the address of the Worker; null for the one on this computer. */
  worker: string | null
  /** Null when it does not say which version it runs. */
  workerVersion: string | null
  ownVersion: string
  oldestVersion: string
}

/** What a person reads: in the windows, and in the startup dialog, which has no locale files. */
export const workerTooOldTexts = {
  en: {
    workerTooOld:
      'The Worker {{worker}} runs OpenCove {{workerVersion}}. This is OpenCove {{ownVersion}}, which works with {{oldestVersion}} and later, so it gave that Worker no work. Sessions that run there go on, but you can reach them again only after that Worker is updated, or with the older app. To update it, install OpenCove {{ownVersion}} where it runs and restart it; this ends the programs that run in it.',
    workerTooOldHere:
      'The Worker on this computer runs OpenCove {{workerVersion}}. This is OpenCove {{ownVersion}}, which works with {{oldestVersion}} and later, so it gave that Worker no work. Sessions that run there go on, but you can reach them again only after that Worker is updated, or with the older app. To update it, stop it (run opencove worker stop, or quit the app that started it) and start OpenCove {{ownVersion}} again; this ends the programs that run in it.',
    workerVersionUnknown: '(unknown version)',
  },
  'zh-CN': {
    workerTooOld:
      'Worker {{worker}} 运行的是 OpenCove {{workerVersion}}。当前 OpenCove 是 {{ownVersion}}，只支持 {{oldestVersion}} 及更高版本的 Worker，因此没有让它执行任何操作。在那里运行的会话会继续运行，但要等该 Worker 更新后，或使用旧版应用，才能再次访问它们。更新方法：在它所在的机器上安装 OpenCove {{ownVersion}} 并重启 Worker；重启会结束其中正在运行的程序。',
    workerTooOldHere:
      '这台电脑上的 Worker 运行的是 OpenCove {{workerVersion}}。当前 OpenCove 是 {{ownVersion}}，只支持 {{oldestVersion}} 及更高版本的 Worker，因此没有让它执行任何操作。在那里运行的会话会继续运行，但要等该 Worker 更新后，或使用旧版应用，才能再次访问它们。更新方法：先停止它（运行 opencove worker stop，或退出启动它的应用），再重新启动 OpenCove {{ownVersion}}；这会结束其中正在运行的程序。',
    workerVersionUnknown: '（未知版本）',
  },
} as const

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

/** The English text of logs and of the CLI; people read `workerTooOldTexts` in their language. */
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

type WorkerTooOldTextKey = keyof (typeof workerTooOldTexts)['en']

/** The text in the language of `translate`. */
export function translateWorkerTooOld(
  refusal: WorkerTooOldDetails,
  translate: (key: `messages.${WorkerTooOldTextKey}`, values?: Record<string, string>) => string,
): string {
  const { worker, ownVersion, oldestVersion } = refusal
  const workerVersion = refusal.workerVersion ?? translate('messages.workerVersionUnknown')
  return worker === null
    ? translate('messages.workerTooOldHere', { workerVersion, ownVersion, oldestVersion })
    : translate('messages.workerTooOld', { worker, workerVersion, ownVersion, oldestVersion })
}

/** The same text where the app's translations are not loaded. */
export function workerTooOldText(
  refusal: WorkerTooOldDetails,
  language: keyof typeof workerTooOldTexts,
): string {
  const texts = workerTooOldTexts[language]
  return translateWorkerTooOld(refusal, (key, values = {}) =>
    texts[key.slice('messages.'.length) as WorkerTooOldTextKey].replace(
      /\{\{(\w+)\}\}/g,
      (_placeholder, name: string) => values[name] ?? '',
    ),
  )
}
