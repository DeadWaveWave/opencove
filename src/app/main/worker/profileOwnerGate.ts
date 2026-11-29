import { resolve } from 'node:path'
import {
  acquireWorkerOwnerLock,
  type WorkerOwnerLock,
} from '../../../platform/process/workerOwnerLock'

export type ProfileOwnerLockResult<T> = { status: 'acquired'; value: T } | { status: 'busy' }

// One tail per profile: main's own offline writes and stale-file repairs queue behind each other
// here, so they never see each other as a foreign holder of the kernel lock. Main never waits for
// a foreign holder: `busy` is returned at once.
const tails = new Map<string, Promise<void>>()

export async function withProfileOwnerLock<T>(
  userDataPath: string,
  operation: () => Promise<T>,
  dependencies: { acquire?: (userDataPath: string) => WorkerOwnerLock } = {},
): Promise<ProfileOwnerLockResult<T>> {
  const key = resolve(userDataPath)
  const acquire = dependencies.acquire ?? acquireWorkerOwnerLock
  const previous = tails.get(key) ?? Promise.resolve()
  const run = async (): Promise<ProfileOwnerLockResult<T>> => {
    const owner = acquire(userDataPath)
    if (owner.status === 'busy') {
      return { status: 'busy' }
    }
    try {
      return { status: 'acquired', value: await operation() }
    } finally {
      owner.release()
    }
  }
  const result = previous.then(run, run)
  const tail = result.then(
    () => undefined,
    () => undefined,
  )
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) {
      tails.delete(key)
    }
  })
  return await result
}
