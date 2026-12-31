import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import {
  startRemoteWorker,
  stopRemoteWorker,
  type RemoteWorkerHandle,
} from '../../e2e/m6.endpoints-mounts.integration.helpers'

export type ExitObservation = { code: number | null; signal: NodeJS.Signals | null }

export type StopFixture = {
  root: string
  profile: string
  token: string
  worker: RemoteWorkerHandle
  exited: Promise<ExitObservation>
  cleanup: () => Promise<void>
}

async function size(file: string): Promise<number | null> {
  return await stat(file).then(
    value => value.size,
    () => null,
  )
}

/** A real CLI-started Worker on a throwaway profile, with a durable write already in its WAL. */
export async function startStopFixture(options: { parentPid?: number } = {}): Promise<StopFixture> {
  const root = await mkdtemp(join(tmpdir(), 'opencove-worker-stop-'))
  const profile = join(root, 'profile')
  const token = randomUUID()
  await mkdir(profile, { recursive: true })
  const worker = await startRemoteWorker({
    hostname: '127.0.0.1',
    token,
    userDataDir: profile,
    homeDir: join(root, 'home'),
    approveRoot: root,
    ...options,
  })
  const exited = new Promise<ExitObservation>(resolve =>
    worker.child.once('exit', (code, signal) => resolve({ code, signal })),
  )
  const invoke = async (kind: 'query' | 'command', id: string, payload: unknown = null) => {
    const response = await fetch(`http://127.0.0.1:${worker.port}/invoke`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ kind, id, payload }),
    })
    return (await response.json()) as { ok: boolean; value?: { revision: number } }
  }
  const current = await invoke('query', 'sync.state')
  const written = await invoke('command', 'sync.writeState', {
    state: { formatVersion: 1, activeWorkspaceId: null, workspaces: [], settings: {} },
    baseRevision: current.value?.revision ?? 0,
  })
  expect(written.ok, worker.logs()).toBe(true)
  // The write must be in the WAL, so a Worker that never checkpoints leaves a visible trace.
  expect(await size(join(profile, 'opencove.db-wal'))).toBeGreaterThan(0)
  return {
    root,
    profile,
    token,
    worker,
    exited,
    cleanup: async () => {
      await stopRemoteWorker(worker.child)
      await rm(root, { recursive: true, force: true })
    },
  }
}

/**
 * What a Worker that ran its own disposal leaves behind, proven by its effects rather than a log:
 * a clean exit, no discovery files, a checkpointed WAL and a profile the next Worker can own.
 */
export async function expectDisposed(fixture: StopFixture, exit: ExitObservation): Promise<void> {
  const { profile, worker } = fixture
  expect(exit, worker.logs()).toEqual({ code: 0, signal: null })
  expect(await size(join(profile, 'worker-control-surface.json')), 'connection file').toBeNull()
  expect(await size(join(profile, 'opencove-worker.lock')), 'lock metadata').toBeNull()
  const wal = await size(join(profile, 'opencove.db-wal'))
  expect(wal === null || wal === 0, `WAL checkpointed (size ${String(wal)})`).toBe(true)

  const next = await startRemoteWorker({
    hostname: '127.0.0.1',
    token: randomUUID(),
    userDataDir: profile,
    homeDir: join(fixture.root, 'home'),
    approveRoot: fixture.root,
  })
  try {
    expect(next.child.exitCode).toBeNull()
  } finally {
    await stopRemoteWorker(next.child)
  }
}
