/**
 * The one test gate for APIs that exist only so tests can seed state: the debug crash-host switch
 * and the raw workspace-state write. Both variables live in Main and preload, which a renderer
 * cannot set.
 */
export function isTestGateEnabled(): boolean {
  return (
    process.env.NODE_ENV === 'test' || typeof process.env.OPENCOVE_TEST_USER_DATA_DIR === 'string'
  )
}
