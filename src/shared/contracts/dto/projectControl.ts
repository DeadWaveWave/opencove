export interface RenameProjectInput {
  projectId: string
  name: string
}

export interface RenameProjectResult {
  changed: boolean
  revision: number
  id: string
  name: string
  previousName: string
  warnings: string[]
}

export interface RemoveProjectInput {
  projectId: string
  /** Report the scope and write nothing. */
  dryRun?: boolean
  /** Allow removing the project that contains the calling node. */
  includingSelf?: boolean
}

export interface ProjectRemovalSession {
  nodeId: string
  kind: string
  title: string
  sessionId: string
  status: string | null
  /** Whether the session is running now: the one that a removal actually stops. */
  live: boolean
  /** True for a session OpenCove manages for a Claude agent: it gets no stop request. */
  kept?: boolean
}

export interface ProjectRemovalScope {
  spaces: number
  nodes: { total: number; byKind: Record<string, number> }
  /** Sessions in the project: each receives a stop request unless it is `kept`. */
  sessions: ProjectRemovalSession[]
  /** Project mounts. Removing a project leaves them, and approved roots, in place. */
  mounts: Array<{ mountId: string; name: string; rootPath: string; endpointId: string }>
  containsCaller: boolean
}

export interface RemoveProjectResult {
  changed: boolean
  dryRun: boolean
  revision: number
  id: string
  name: string
  path: string
  scope: ProjectRemovalScope
  /** Present after a real removal: how stopping the project runtimes went; failed holds session or node IDs. */
  runtimeCleanup?: { attempted: boolean; ok: boolean; failed: string[] }
  activeProjectId: string | null
  warnings: string[]
}
