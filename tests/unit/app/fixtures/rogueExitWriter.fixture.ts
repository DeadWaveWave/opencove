// Fixture for agentExitRendererWriter.guard.spec.ts: renderer code that writes a PTY exit onto an
// agent node directly. The I1 scan must flag it.
export function markAgentExited(
  node: { data: Record<string, unknown> },
  exitCode: number,
): { data: Record<string, unknown> } {
  return {
    ...node,
    data: {
      ...node.data,
      status: exitCode === 0 ? 'exited' : 'failed',
      endedAt: new Date().toISOString(),
      exitCode,
    },
  }
}
