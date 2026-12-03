// The two Worker calls of a window's recovery (#427): the human-only approval of a workspace root
// (`workspace.approveRoot`), which rejects when it is refused, and the stop of a session that was
// started for a window that no longer exists.
export async function approveWorkspaceRoot(path: string): Promise<void> {
  await window.opencoveApi.controlSurface.invoke({
    kind: 'command',
    id: 'workspace.approveRoot',
    payload: { path },
  })
}

export async function killPreparedSession(sessionId: string): Promise<void> {
  await window.opencoveApi.pty.kill({ sessionId })
}
