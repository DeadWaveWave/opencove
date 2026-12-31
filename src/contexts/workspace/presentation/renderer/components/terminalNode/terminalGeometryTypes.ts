export type PtySize = { cols: number; rows: number }

export type InitialTerminalNodeGeometryCommitResult = PtySize & {
  changed: boolean
  // From the Worker's result; without one the snapshot has to match in size.
  geometryRevision?: number | null
}

export type FitTerminalNodeOptions = {
  refreshWhenStable?: boolean
  logWhenStable?: boolean
}
