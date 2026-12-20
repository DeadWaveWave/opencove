import type {
  ListTerminalProfilesResult,
  PresentationSnapshotTerminalResult,
  SpawnTerminalInput,
  TerminalCanonicalPtyGeometry,
  TerminalRuntimeKind,
} from '../../../../shared/contracts/dto'

export type TerminalPresentationGeometryCommitResult = {
  status: 'accepted' | 'superseded'
  changed: boolean
  geometry: TerminalCanonicalPtyGeometry
}

export interface TerminalPresentationGeometryRequest {
  cols: number
  rows: number
  baseGeometryRevision?: number | null
}

/** Main's headless mirror of one session's screen, fed with its PTY output. */
export interface TerminalPresentationMirror {
  applyOutput: (seq: number, data: string) => Promise<void>
  snapshot: () => Promise<PresentationSnapshotTerminalResult>
  resize: (
    cols: number,
    rows: number,
    revision?: number | null,
  ) => { cols: number; rows: number; changed: boolean; revision: number | null }
  planGeometryCommit: (
    request: TerminalPresentationGeometryRequest,
  ) => TerminalPresentationGeometryCommitResult
  getGeometry: () => TerminalCanonicalPtyGeometry
  commitGeometry: (
    request: TerminalPresentationGeometryRequest,
  ) => TerminalPresentationGeometryCommitResult
  dispose: () => void
}

export type CreateTerminalPresentationMirror = (input: {
  sessionId: string
}) => TerminalPresentationMirror

export interface ResolvedTerminalProfileSpawn {
  command: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  profileId: string | null
  runtimeKind: TerminalRuntimeKind
}

export interface TerminalProfilePort {
  listProfiles: () => Promise<ListTerminalProfilesResult>
  resolveTerminalSpawn: (input: SpawnTerminalInput) => Promise<ResolvedTerminalProfileSpawn>
}

/** The machine services the local PTY runtime needs, supplied by the composition root. */
export interface TerminalHostPorts {
  createPresentationMirror: CreateTerminalPresentationMirror
  profiles: TerminalProfilePort
  resolveDefaultShell: () => string
}
