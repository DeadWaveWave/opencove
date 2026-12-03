// The human-only approval of a workspace root (`workspace.approveRoot`), the one a window's
// "Approve folder" action goes through (#427). It rejects when the approval is refused.
export async function approveWorkspaceRoot(path: string): Promise<void> {
  await window.opencoveApi.controlSurface.invoke({
    kind: 'command',
    id: 'workspace.approveRoot',
    payload: { path },
  })
}
