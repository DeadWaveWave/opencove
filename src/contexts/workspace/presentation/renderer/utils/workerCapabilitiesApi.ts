/** The connected Worker's capabilities, or undefined when there is no Control Surface to ask. */
export function createWorkerCapabilitiesReader(): (() => Promise<unknown>) | undefined {
  const invoke = window.opencoveApi?.controlSurface?.invoke
  if (!invoke) {
    return undefined
  }
  return () => invoke({ kind: 'query', id: 'system.capabilities', payload: {} })
}
