/** The connected Worker's capabilities, or undefined when there is no Control Surface to ask. */
export function createWorkerCapabilitiesReader(): (() => Promise<unknown>) | undefined {
  const invoke = window.opencoveApi?.controlSurface?.invoke
  if (!invoke) {
    return undefined
  }
  return () => invoke({ kind: 'query', id: 'system.capabilities', payload: {} })
}

/** Names the Control Surface connection the reader above asks; another connection is another Worker. */
export function readWorkerConnectionKey(): unknown {
  return window.opencoveApi?.controlSurface?.invoke
}
