import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { expect } from '@playwright/test'
import type { GetSessionSnapshotResult } from '../../../src/shared/contracts/dto/controlSurface'
import type { CreateNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import {
  startRemoteWorker,
  stopRemoteWorker,
} from '../../e2e/m6.endpoints-mounts.integration.helpers'
import { alive, descendants } from './processes'

export type Binding = { nodeId: string; sessionId: string }
export type WorkerFixture = Awaited<ReturnType<typeof startWorkerFixture>>

export async function startWorkerFixture(
  options: {
    agentSessionScenario?: string
    prepare?: (root: string) => Promise<Record<string, string>>
  } = {},
) {
  const base = resolve('artifacts/worker-cli')
  await mkdir(base, { recursive: true })
  const root = await mkdtemp(join(base, 'case-'))
  const workspace = join(root, 'project')
  const profile = join(root, 'profile')
  const token = randomUUID()
  let preparedEnv: Record<string, string> | undefined
  const start = () =>
    startRemoteWorker({
      hostname: '127.0.0.1',
      // The Worker binds an ephemeral port and publishes it; no reserved port can be taken first.
      port: 0,
      token,
      userDataDir: profile,
      homeDir: join(root, 'home'),
      approveRoot: root,
      agentSessionScenario: options.agentSessionScenario ?? 'stdin-echo',
      env: {
        OPENCOVE_TEST_USE_REAL_AGENTS: '0',
        OPENCOVE_TEST_NODE_EXECUTABLE: process.execPath,
        OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
        OPENCOVE_TEST_CLAUDE_HOOK_INSTALL_FAILURE: '0',
        OPENCOVE_TEST_CODEX_HOOK_INSTALL_FAILURE: '0',
        CLAUDE_CONFIG_DIR: join(root, 'claude'),
        CODEX_HOME: join(root, 'codex'),
        ...preparedEnv,
      },
    })
  let handle: Awaited<ReturnType<typeof startRemoteWorker>>
  try {
    await mkdir(workspace)
    preparedEnv = await options.prepare?.(root)
    handle = await start()
  } catch (error) {
    await rm(root, { recursive: true, force: true })
    throw error
  }
  const observedPids = new Set<number>([handle.child.pid!])
  async function recordProcesses() {
    for (const pid of await descendants(handle.child.pid!)) {
      observedPids.add(pid)
    }
  }
  async function invoke<T = unknown>(
    id: string,
    payload: unknown = null,
    kind: 'command' | 'query' = 'command',
  ): Promise<T> {
    const response = await fetch(`http://127.0.0.1:${handle.port}/invoke`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        id,
        kind,
        payload,
        clientFeatures: { managedClaudeResumeBindingV1: true },
      }),
      signal: AbortSignal.timeout(15_000),
    })
    const envelope = await response.json()
    if (!response.ok || !envelope.ok) {
      throw new Error(`${id}: ${JSON.stringify(envelope)}\n${handle.logs()}`)
    }
    await recordProcesses()
    return envelope.value as T
  }
  async function stop() {
    try {
      await recordProcesses()
    } finally {
      // A failed process census must not prevent stopping the Worker we started.
      await stopRemoteWorker(handle.child)
    }
    await expect
      .poll(() => [...observedPids].filter(alive), {
        timeout: 10_000,
        message: `Worker and every observed PTY descendant must exit: ${handle.logs()}`,
      })
      .toEqual([])
  }

  return {
    root,
    workspace,
    profile,
    token,
    port: () => handle.port,
    /** Control Surface URL of the running Worker, for CLI processes started by a test. */
    endpoint: () => `http://127.0.0.1:${handle.port}`,
    invoke,
    async seed(
      projectId: string,
      nodes: unknown[] = [],
      spaces: unknown[] = [],
      settings: Record<string, unknown> = {},
      /** More fields of the project's record, such as `collapsedNodeIds`. */
      workspaceFields: Record<string, unknown> = {},
    ) {
      const result = await invoke<{ ok: boolean }>('sync.writeWorkspaceStateRaw', {
        raw: JSON.stringify({
          formatVersion: 1,
          activeWorkspaceId: projectId,
          settings,
          workspaces: [
            {
              id: projectId,
              name: 'CLI contract',
              path: workspace,
              activeSpaceId: null,
              nodes,
              spaces,
              ...workspaceFields,
            },
          ],
        }),
      })
      expect(result.ok).toBe(true)
      await invoke('mount.create', {
        projectId,
        endpointId: 'local',
        rootPath: workspace,
        name: 'Local',
      })
    },
    async createTerminal(
      projectId: string,
      kind: 'terminal' | 'agent' = 'terminal',
      spaceId?: string,
      /** A terminal's shell; `/bin/bash` is one whose agent activity the Worker observes. */
      shell?: string,
    ): Promise<Binding> {
      const result = await invoke<CreateNodeResult>('node.create', {
        projectId,
        kind,
        title: kind === 'agent' ? 'Reader' : 'Shell',
        ...(spaceId ? { space: { kind: 'spaceId', spaceId } } : {}),
        // No x/y: the Worker places the node, as it does for a caller that names no position.
        frame: { width: 760, height: 540 },
        data:
          kind === 'agent'
            ? { provider: 'codex', prompt: '' }
            : { shell: shell ?? (process.platform === 'win32' ? 'powershell.exe' : '/bin/sh') },
      })
      expect(result.node.sessionId, 'Created node owns a real PTY').toBeTruthy()
      return { nodeId: result.node.id, sessionId: result.node.sessionId! }
    },
    async snapshot(sessionId: string) {
      return (await invoke<GetSessionSnapshotResult>('session.snapshot', { sessionId }, 'query'))
        .scrollback
    },
    async restart() {
      await stop()
      observedPids.clear()
      handle = await start()
      observedPids.add(handle.child.pid!)
    },
    async liveProcesses() {
      await recordProcesses()
      return [...observedPids].filter(alive)
    },
    async close() {
      try {
        await stop()
      } finally {
        // Failed cleanup must still leave no fixture-owned processes on the shared machine.
        for (const pid of observedPids) {
          if (alive(pid)) {
            process.kill(pid, 'SIGKILL')
          }
        }
        await rm(root, { recursive: true, force: true })
      }
    },
  }
}

export async function withWorker(
  execute: (worker: WorkerFixture) => Promise<void>,
  options: Parameters<typeof startWorkerFixture>[0] = {},
) {
  const worker = await startWorkerFixture(options)
  try {
    await execute(worker)
  } finally {
    await worker.close()
  }
}
