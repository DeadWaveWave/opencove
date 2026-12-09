import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

export type WorkerOwnerLock = { status: 'acquired'; release: () => void } | { status: 'busy' }

// A held lock is an open connection, and better-sqlite3 closes a connection that becomes
// unreachable, which releases the kernel lock. Every held connection stays reachable here, so the
// profile stays owned until release() or process exit, whatever the caller keeps.
const heldConnections = new Set<Database.Database>()

/** This file is permanent: unlinking it would create a second locking domain. */
export function acquireWorkerOwnerLock(userDataPath: string): WorkerOwnerLock {
  mkdirSync(userDataPath, { recursive: true })
  const db = new Database(resolve(userDataPath, 'opencove-worker-owner.lock.db'), { timeout: 0 })
  try {
    db.pragma('busy_timeout = 0')
    db.pragma('locking_mode = EXCLUSIVE')
    db.exec('BEGIN EXCLUSIVE; COMMIT;')
    heldConnections.add(db)
    return {
      status: 'acquired',
      release: () => {
        heldConnections.delete(db)
        if (db.open) {
          db.close()
        }
      },
    }
  } catch (error) {
    db.close()
    if ((error as { code?: string }).code === 'SQLITE_BUSY') {
      return { status: 'busy' }
    }
    throw error
  }
}
