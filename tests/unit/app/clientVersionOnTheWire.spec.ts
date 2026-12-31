// @vitest-environment node
import { Script } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startWorkerOfVersion, type WorkerOfVersion } from '../../support/workerOfVersion'
import type { CliIo } from '../../../src/app/cli/core/io'

vi.mock('electron', () => ({
  webContents: {
    fromId: () => ({ isDestroyed: () => false, getType: () => 'window', once: vi.fn() }),
    getAllWebContents: () => [],
  },
}))

import { version } from '../../../package.json'
import { agentEvents } from '../../../src/app/cli/core/agentEvents'
import { run } from '../../../src/app/cli/core/run'
import { invokeControlSurface as invokeLifecycle } from '../../../src/app/cli/invoke.mjs'
import { RemotePtyEndpointProxy } from '../../../src/app/main/controlSurface/ptyStream/remotePtyEndpointProxy'
import { invokeControlSurface } from '../../../src/app/main/controlSurface/remote/controlSurfaceHttpClient'
import { createRemotePtyRuntime } from '../../../src/app/main/controlSurface/remote/remotePtyRuntime'
import { registerWorkerSyncBridge } from '../../../src/app/main/controlSurface/remote/workerSyncBridge'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import { renderWorkerWebShellClientScript } from '../../../src/app/main/controlSurface/workerWebShellClientScript'
import { BrowserPtyClient } from '../../../src/app/renderer/browser/BrowserPtyClient'
import { invokeBrowserControlSurface } from '../../../src/app/renderer/browser/browserControlSurface'
import { installBrowserOpenCoveApi } from '../../../src/app/renderer/browser/browserOpenCoveApi'
import { invokeManagedRuntime } from '../../../src/contexts/topology/infrastructure/managedRuntime/managedRuntimeProbe'

const ping = { kind: 'query', id: 'system.ping', payload: null } as const

let worker: WorkerOfVersion
let cleanups: Array<() => unknown> = []

beforeEach(async () => {
  worker = await startWorkerOfVersion('0.7.0')
})

afterEach(async () => {
  for (const cleanup of cleanups.toReversed()) {
    // eslint-disable-next-line no-await-in-loop -- in order
    await cleanup()
  }
  cleanups = []
  vi.unstubAllGlobals()
  await worker.close()
})

function cli(...args: string[]) {
  const silent = { write: () => undefined }
  const env = {
    OPENCOVE_CONTROL_URL: worker.url,
    OPENCOVE_CONTROL_TOKEN: worker.connection.token,
  }
  const abort = new AbortController()
  cleanups.push(() => abort.abort())
  const io: CliIo = {
    stdout: silent,
    stderr: silent,
    env,
    fetch,
    now: Date.now,
    signal: abort.signal,
    readTextFile: async () => Promise.reject(new Error('missing')),
    readStdinText: async () => '',
    defaultProfiles: () => ({ primary: '/profile', others: [] }),
    isProcessAlive: () => true,
  }
  void run(args, io)
}

/** The page of the Web client, served by this Worker. */
function openPage() {
  const nodeFetch = fetch
  const opened: string[] = []
  const location = new URL(worker.url)
  const page = Object.assign(new EventTarget(), { location, setTimeout, clearTimeout })
  vi.stubGlobal('window', page)
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) =>
    nodeFetch(new URL(path, worker.url), init),
  )
  vi.stubGlobal(
    'EventSource',
    class {
      constructor(url: string) {
        opened.push(url)
      }
      addEventListener() {}
      close() {}
    },
  )
  return opened
}

describe('every client tells the Worker its version', () => {
  const requests: Array<[string, () => unknown]> = [
    [
      'Desktop, and Home to a remote Worker',
      async () => await invokeControlSurface(worker.connection, ping),
    ],
    [
      'the state events of Desktop',
      () => cleanups.push(registerWorkerSyncBridge(async () => worker.connection).dispose),
    ],
    [
      'the control of a managed runtime',
      async () =>
        await invokeManagedRuntime({ ...worker.connection, deploymentId: 'd' }, 'system.ping'),
    ],
    ['a CLI command', () => cli('ping')],
    ['the CLI event stream', () => cli('events', '--count', '1')],
    [
      'the CLI stream that waits for an agent',
      async () => {
        const { connection, url: endpoint } = worker
        const options = { connection: { ...connection, endpoint }, epoch: 'e', afterSeq: 0, fetch }
        const stream = agentEvents({ ...options, signal: new AbortController().signal })
        await stream.next().catch(() => undefined)
      },
    ],
    ['opencove worker', async () => await invokeLifecycle(worker.connection, ping)],
    [
      'the Web client',
      async () => {
        openPage()
        await invokeBrowserControlSurface(ping).catch(() => undefined)
      },
    ],
  ]

  it.each(requests)('in every request: %s', async (_client, ask) => {
    await ask()
    await vi.waitFor(() => expect(worker.asked).not.toHaveLength(0))
    for (const { what, headers } of worker.asked) {
      expect(headers, what).toMatchObject({ 'x-opencove-client-version': version })
    }
  })

  it('in the address of a browser event stream, which has no headers', () => {
    const opened = openPage()
    installBrowserOpenCoveApi()
    window.opencoveApi.sync.onStateUpdated(() => undefined)
    expect(opened).toHaveLength(1)
    expect(new URL(opened[0]!).searchParams.get('clientVersion')).toBe(version)
  })

  it.each<[string, () => unknown]>([
    [
      'desktop',
      () => {
        const runtime = createRemotePtyRuntime({ endpointResolver: async () => worker.connection })
        cleanups.push(() => runtime.dispose())
        void runtime.attach(1, 's-1', 0).catch(() => undefined)
      },
    ],
    [
      'worker',
      () => {
        const nothing = () => undefined
        const proxy = new RemotePtyEndpointProxy({
          endpointId: 'endpoint-1',
          topology: {
            resolveRemoteEndpointConnection: async () => worker.connection,
          } as unknown as WorkerTopologyStore,
          emitData: nothing,
          emitExit: nothing,
          emitMetadata: nothing,
          emitForeground: nothing,
          emitState: nothing,
          emitPresentationReset: async () => undefined,
          emitPresentationResetCommitted: nothing,
        })
        cleanups.push(() => proxy.dispose())
        proxy.attach('s-1', 0)
      },
    ],
    [
      'web',
      () => {
        openPage()
        const client = new BrowserPtyClient()
        void client.attach({ sessionId: 's-1' }).catch(() => undefined)
      },
    ],
    ['cli', () => cli('pty', 'attach', '--session', 's-1')],
  ])('in the first message of a terminal stream: %s', async (kind, open) => {
    open()
    await vi.waitFor(() => expect(worker.hellos).not.toHaveLength(0))
    expect(worker.hellos[0]).toMatchObject({ type: 'hello', client: { kind, version } })
  })

  it('in the plain page that a Worker without the Web client serves', () => {
    const script = renderWorkerWebShellClientScript()
    // It is valid as a program, and names the version in each of its three requests.
    expect(() => new Script(script)).not.toThrow()
    expect(script).toContain(`"x-opencove-client-version":"${version}"`)
    expect(script).toContain(`"clientVersion":"${version}"`)
    expect(script).toContain(`{"kind":"web","version":"${version}"}`)
  })
})
