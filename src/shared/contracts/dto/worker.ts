export interface WorkerConnectionInfoDto {
  version: number
  pid: number
  hostname: string
  port: number
  token: string
  createdAt: string
  appVersion: string | null
  startedBy?: 'cli' | 'desktop' | 'managed'
}

/**
 * The first line a Worker process prints: its connection, or that of the Worker that already runs
 * for the profile, with `alreadyRunning`. In the second case the process ends without a start.
 */
export interface WorkerReadyLine extends WorkerConnectionInfoDto {
  alreadyRunning?: true
}

export interface WorkerStatusResult {
  status: 'running' | 'stopped'
  connection: WorkerConnectionInfoDto | null
  /** Set when Desktop uses a CLI-started Worker built from another app version; shown, never acted on. */
  versionSkew?: { workerAppVersion: string | null; desktopAppVersion: string }
}
