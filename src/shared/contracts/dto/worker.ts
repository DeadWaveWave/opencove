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

export interface WorkerStatusResult {
  status: 'running' | 'stopped'
  connection: WorkerConnectionInfoDto | null
  /** Set when Desktop uses a CLI-started Worker built from another app version; shown, never acted on. */
  versionSkew?: { workerAppVersion: string | null; desktopAppVersion: string }
}
