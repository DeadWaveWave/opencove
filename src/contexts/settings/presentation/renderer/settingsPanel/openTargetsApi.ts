/** The only place the Open in settings page reaches the preload bridge. */
export function getOpenTargetsBridge() {
  const workspace = window.opencoveApi?.workspace
  const read = workspace?.readOpenTargets
  const write = workspace?.writeOpenTargets
  return typeof read === 'function' && typeof write === 'function' ? { read, write } : null
}
