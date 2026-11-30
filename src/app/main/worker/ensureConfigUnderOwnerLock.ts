import { withProfileOwnerLock } from './profileOwnerGate'

// First-run creation and repair of home-worker.json is a write, so main does it only as the
// profile's owner-lock holder. When another process holds the lock, a Worker owns the file: main
// reads it and never writes, and never waits.
export async function ensureConfigUnderOwnerLock<T>(
  userDataPath: string,
  operations: { ensure: () => Promise<T>; read: () => Promise<T> },
): Promise<T> {
  const result = await withProfileOwnerLock(userDataPath, operations.ensure)
  return result.status === 'acquired' ? result.value : await operations.read()
}
