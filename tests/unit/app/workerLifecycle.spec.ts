import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { CONTROL_SURFACE_PROTOCOL_VERSION } from '../../../src/app/cli/constants.mjs'
import {
  CONTROL_SURFACE_SHUTDOWN_WATCHDOG_MS,
  LOCAL_WORKER_STOP_TIMEOUT_MS,
} from '../../../src/shared/runtime/controlSurfaceShutdown'
import {
  getWorkerLifecycleStatus,
  stopWorkerLifecycle,
  WorkerLifecycleError,
} from '../../../src/app/cli/workerLifecycle.mjs'

const tempDirs = []

describe('CLI worker lifecycle', () => {
  afterEach(async () => {
    vi.unstubAllGlobals()
    await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
  })

  async function createTempUserDataDir() {
    const dir = await mkdtemp(join(tmpdir(), 'opencove-test-worker-lifecycle-'))
    tempDirs.push(dir)
    return dir
  }

  async function writeWorkerConnection(userDataPath, overrides = {}) {
    const info = {
      version: 1,
      pid: 12345,
      hostname: '127.0.0.1',
      port: 4567,
      token: 'token123',
      createdAt: new Date().toISOString(),
      startedBy: 'cli',
      ...overrides,
    }

    await writeFile(
      resolve(userDataPath, 'worker-control-surface.json'),
      `${JSON.stringify(info)}\n`,
      'utf8',
    )

    return info
  }

  function installReachableWorkerFetch() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input, init) => {
        const request = JSON.parse(String(init?.body ?? '{}'))
        const ok = value => JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value })

        if (request.id === 'system.ping') {
          return new Response(ok({ ok: true, now: new Date().toISOString(), pid: 12345 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        }

        if (request.id === 'system.capabilities') {
          return new Response(
            ok({
              ok: true,
              now: new Date().toISOString(),
              pid: 12345,
              protocolVersion: CONTROL_SURFACE_PROTOCOL_VERSION,
              appVersion: null,
              features: {
                webShell: true,
                sync: { state: true, events: true },
                sessionStreaming: {
                  enabled: true,
                  ptyProtocolVersion: 1,
                  replayWindowMaxBytes: 400_000,
                  roles: { viewer: true, controller: true },
                  webAuth: { ticketToCookie: true, cookieSession: true },
                },
              },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }

        return new Response(ok({ ok: true }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }),
    )
  }

  it('reports CLI-started local workers with lifecycle metadata', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 2222, startedBy: 'cli' })
    installReachableWorkerFetch()

    const status = await getWorkerLifecycleStatus({
      userData: userDataPath,
      isProcessAlive: pid => pid === 2222,
      all: true,
    })

    expect(status.status).toBe('running')
    expect(status.workers).toEqual([
      expect.objectContaining({
        status: 'running',
        pid: 2222,
        userDataPath,
        startedBy: 'cli',
        appVersion: null,
        reachable: true,
      }),
    ])
  })

  it('stops CLI-started local workers by pid', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 3333, startedBy: 'cli' })
    installReachableWorkerFetch()

    let alive = true
    const sendSignal = vi.fn((_pid, _signal) => {
      alive = false
    })

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        pid: '3333',
        isProcessAlive: pid => pid === 3333 && alive,
        sendSignal,
        stopTimeoutMs: 20,
      }),
    ).resolves.toEqual({
      status: 'stopped',
      stopped: true,
      pid: 3333,
      userDataPath,
      startedBy: 'cli',
      forced: false,
    })
    expect(sendSignal).toHaveBeenCalledWith(3333, 'SIGTERM')
  })

  it('refuses to stop Desktop-started local workers without force', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 4444, startedBy: 'desktop' })
    installReachableWorkerFetch()
    const sendSignal = vi.fn()

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        isProcessAlive: pid => pid === 4444,
        sendSignal,
      }),
    ).rejects.toMatchObject({
      code: 'not_cli_owned',
      name: 'WorkerLifecycleError',
    })
    expect(sendSignal).not.toHaveBeenCalled()
  })

  it('reports managed local workers as managed', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 5555, startedBy: 'managed' })
    installReachableWorkerFetch()

    const status = await getWorkerLifecycleStatus({
      userData: userDataPath,
      isProcessAlive: pid => pid === 5555,
      all: true,
    })

    expect(status.workers).toEqual([expect.objectContaining({ pid: 5555, startedBy: 'managed' })])
  })

  it('refuses to stop managed local workers without force and sends no signal', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 5556, startedBy: 'managed' })
    installReachableWorkerFetch()
    const sendSignal = vi.fn()

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        isProcessAlive: pid => pid === 5556,
        sendSignal,
      }),
    ).rejects.toMatchObject({
      code: 'managed_worker',
      message:
        '[opencove] refusing to stop managed worker pid 5556: it belongs to a managed deployment; pass --force to override.',
    })
    expect(sendSignal).not.toHaveBeenCalled()
  })

  it('force-stops managed local workers', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 5557, startedBy: 'managed' })
    installReachableWorkerFetch()
    let alive = true
    const sendSignal = vi.fn(() => {
      alive = false
    })

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        force: true,
        isProcessAlive: pid => pid === 5557 && alive,
        sendSignal,
        stopTimeoutMs: 20,
      }),
    ).resolves.toMatchObject({ stopped: true, pid: 5557, startedBy: 'managed', forced: true })
    expect(sendSignal).toHaveBeenCalled()
  })

  it('force-stops Desktop-started local workers without requiring reachability', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 4545, startedBy: 'desktop' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('fetch should not be called for forced stop')
      }),
    )

    let alive = true
    const sendSignal = vi.fn((_pid, _signal) => {
      alive = false
    })

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        force: true,
        isProcessAlive: pid => pid === 4545 && alive,
        sendSignal,
        stopTimeoutMs: 20,
      }),
    ).resolves.toMatchObject({
      status: 'stopped',
      stopped: true,
      pid: 4545,
      startedBy: 'desktop',
      forced: true,
    })
    // A forced stop skips the reachability probe; it may still ask the Worker to stop itself.
    const probed = vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => JSON.parse(String(init?.body ?? '{}')).id)
      .filter(id => id === 'system.ping' || id === 'system.capabilities')
    expect(probed).toEqual([])
    const requested = vi
      .mocked(fetch)
      .mock.calls.map(([, init]) => JSON.parse(String(init?.body ?? '{}')).id)
    expect(requested).toEqual(['worker.shutdown'])
    expect(sendSignal).toHaveBeenCalledWith(4545, 'SIGTERM')
  })

  it('refuses to stop unreachable CLI-started local workers without force', async () => {
    const userDataPath = await createTempUserDataDir()
    await writeWorkerConnection(userDataPath, { pid: 4646, startedBy: 'cli' })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('worker is not reachable')
      }),
    )
    const sendSignal = vi.fn()

    await expect(
      stopWorkerLifecycle({
        userData: userDataPath,
        isProcessAlive: pid => pid === 4646,
        sendSignal,
        timeoutMs: 20,
      }),
    ).rejects.toMatchObject({
      code: 'unreachable_worker',
      name: 'WorkerLifecycleError',
    })
    expect(sendSignal).not.toHaveBeenCalled()
  })

  it('requires an explicit target when multiple local workers are discoverable', async () => {
    const firstUserDataPath = await createTempUserDataDir()
    const secondUserDataPath = await createTempUserDataDir()
    await writeWorkerConnection(firstUserDataPath, { pid: 5555, startedBy: 'cli' })
    await writeWorkerConnection(secondUserDataPath, { pid: 6666, startedBy: 'cli' })

    await expect(
      stopWorkerLifecycle({
        userDataCandidates: [firstUserDataPath, secondUserDataPath],
        isProcessAlive: pid => pid === 5555 || pid === 6666,
      }),
    ).rejects.toBeInstanceOf(WorkerLifecycleError)
  })
  describe('stop request', () => {
    function installStopAwareFetch(options) {
      const requests = []
      installReachableWorkerFetch()
      const reachable = globalThis.fetch
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input, init) => {
          const request = JSON.parse(String(init?.body ?? '{}'))
          if (request.id !== 'worker.shutdown') {
            return await reachable(input, init)
          }
          requests.push({ request, authorization: init?.headers?.authorization, at: Date.now() })
          if (options.reject) {
            throw new Error('connection refused')
          }
          if (options.envelopeError) {
            return new Response(
              JSON.stringify({
                __opencoveControlEnvelope: true,
                ok: false,
                error: { code: 'common.invalid_input' },
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }
          options.onDelivered?.()
          return new Response(
            JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value: { ok: true } }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          )
        }),
      )
      return requests
    }

    it('asks the Worker to dispose itself with the owner token and sends no signal when it exits', async () => {
      const userDataPath = await createTempUserDataDir()
      await writeWorkerConnection(userDataPath, {
        pid: 7001,
        startedBy: 'cli',
        token: 'owner-7001',
      })
      let alive = true
      const requests = installStopAwareFetch({
        onDelivered: () => {
          setTimeout(() => {
            alive = false
          }, 30)
        },
      })
      const sendSignal = vi.fn()

      await expect(
        stopWorkerLifecycle({
          userData: userDataPath,
          isProcessAlive: pid => pid === 7001 && alive,
          sendSignal,
          stopTimeoutMs: 2_000,
        }),
      ).resolves.toMatchObject({ stopped: true, pid: 7001, forced: false })
      expect(requests).toHaveLength(1)
      expect(requests[0].request).toMatchObject({ kind: 'command', id: 'worker.shutdown' })
      expect(requests[0].authorization).toBe('Bearer owner-7001')
      expect(sendSignal).not.toHaveBeenCalled()
    })

    it.each([
      ['the request cannot be delivered', { reject: true }],
      ['the Worker refuses the request', { envelopeError: true }],
    ])('falls back to SIGTERM when %s', async (_name, options) => {
      const userDataPath = await createTempUserDataDir()
      await writeWorkerConnection(userDataPath, { pid: 7002, startedBy: 'cli' })
      installStopAwareFetch(options)
      let alive = true
      const sendSignal = vi.fn(() => {
        alive = false
      })

      await expect(
        stopWorkerLifecycle({
          userData: userDataPath,
          isProcessAlive: pid => pid === 7002 && alive,
          sendSignal,
          stopTimeoutMs: 20,
        }),
      ).resolves.toMatchObject({ stopped: true, pid: 7002 })
      expect(sendSignal).toHaveBeenCalledWith(7002, 'SIGTERM')
    })

    it('falls back to SIGTERM, then SIGKILL under --force, when the Worker takes the request but does not exit', async () => {
      const userDataPath = await createTempUserDataDir()
      await writeWorkerConnection(userDataPath, { pid: 7003, startedBy: 'cli' })
      const requests = installStopAwareFetch({})
      let alive = true
      const signals = []

      await expect(
        stopWorkerLifecycle({
          userData: userDataPath,
          force: true,
          isProcessAlive: pid => pid === 7003 && alive,
          sendSignal: (_pid, signal) => {
            signals.push(signal)
            if (signal === 'SIGKILL') {
              alive = false
            }
          },
          stopTimeoutMs: 20,
        }),
      ).resolves.toMatchObject({ stopped: true, pid: 7003, forced: true })
      expect(requests).toHaveLength(1)
      expect(signals).toEqual(['SIGTERM', 'SIGKILL'])
    })

    it('does not send a stop request, or any signal, to a Desktop-started Worker without --force', async () => {
      const userDataPath = await createTempUserDataDir()
      await writeWorkerConnection(userDataPath, { pid: 7004, startedBy: 'desktop' })
      const requests = installStopAwareFetch({})
      const sendSignal = vi.fn()

      await expect(
        stopWorkerLifecycle({
          userData: userDataPath,
          isProcessAlive: pid => pid === 7004,
          sendSignal,
        }),
      ).rejects.toMatchObject({ code: 'not_cli_owned' })
      expect(requests).toEqual([])
      expect(sendSignal).not.toHaveBeenCalled()
    })

    describe('timing', () => {
      afterEach(() => {
        vi.useRealTimers()
      })

      /** Drive a stop on a fake clock; real file reads still need real turns of the event loop. */
      async function runOnFakeClock(run, maxMs = 120_000) {
        vi.useFakeTimers({
          toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
        })
        const startedAt = Date.now()
        const state = { settled: false }
        const promise = run().finally(() => {
          state.settled = true
        })
        promise.catch(() => undefined)
        while (!state.settled && Date.now() - startedAt < maxMs) {
          await new Promise(done => setImmediate(done))
          await vi.advanceTimersByTimeAsync(50)
        }
        return { result: await promise, startedAt }
      }

      function ackingWorker(onAck) {
        installReachableWorkerFetch()
        const reachable = globalThis.fetch
        vi.stubGlobal(
          'fetch',
          vi.fn(async (input, init) => {
            const request = JSON.parse(String(init?.body ?? '{}'))
            if (request.id !== 'worker.shutdown') {
              return await reachable(input, init)
            }
            onAck()
            return new Response(
              JSON.stringify({ __opencoveControlEnvelope: true, ok: true, value: { ok: true } }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            )
          }),
        )
      }

      it('never signals a Worker that exits 300 ms after the acknowledgement', async () => {
        const userDataPath = await createTempUserDataDir()
        await writeWorkerConnection(userDataPath, { pid: 7101, startedBy: 'cli' })
        let exitAt = Infinity
        ackingWorker(() => {
          exitAt = Date.now() + 300
        })
        const sendSignal = vi.fn()
        await runOnFakeClock(() =>
          stopWorkerLifecycle({
            userData: userDataPath,
            isProcessAlive: pid => pid === 7101 && Date.now() < exitAt,
            sendSignal,
          }),
        )
        expect(sendSignal).not.toHaveBeenCalled()
      })

      it('waits out the Worker disposal budget by default and signals only after it', async () => {
        const userDataPath = await createTempUserDataDir()
        await writeWorkerConnection(userDataPath, { pid: 7102, startedBy: 'cli' })
        let ackedAt = 0
        ackingWorker(() => {
          ackedAt = Date.now()
        })
        // The Worker's own watchdog force-exits it this long after a request; the CLI must outwait it.
        let exitAt = Infinity
        const first = vi.fn()
        const { startedAt } = await runOnFakeClock(async () => {
          exitAt = Date.now() + CONTROL_SURFACE_SHUTDOWN_WATCHDOG_MS + 1_000
          return await stopWorkerLifecycle({
            userData: userDataPath,
            isProcessAlive: pid => pid === 7102 && Date.now() < exitAt,
            sendSignal: first,
          })
        })
        expect(first).not.toHaveBeenCalled()
        expect(LOCAL_WORKER_STOP_TIMEOUT_MS).toBeGreaterThan(CONTROL_SURFACE_SHUTDOWN_WATCHDOG_MS)

        // A Worker that never exits is signalled, but not before that budget has passed.
        const userData2 = await createTempUserDataDir()
        await writeWorkerConnection(userData2, { pid: 7103, startedBy: 'cli' })
        ackingWorker(() => {
          ackedAt = Date.now()
        })
        let signalledAt = -1
        let alive = true
        await runOnFakeClock(() =>
          stopWorkerLifecycle({
            userData: userData2,
            isProcessAlive: pid => pid === 7103 && alive,
            sendSignal: () => {
              signalledAt = Date.now()
              alive = false
            },
          }),
        )
        expect(ackedAt).toBeGreaterThan(0)
        expect(startedAt).toBeGreaterThan(0)
        // Counted from the acknowledgement, as the Worker's watchdog is.
        expect(signalledAt - ackedAt).toBeGreaterThanOrEqual(CONTROL_SURFACE_SHUTDOWN_WATCHDOG_MS)
      })

      it('--force keeps its old bound when the Worker acknowledges and stays alive', async () => {
        const userDataPath = await createTempUserDataDir()
        await writeWorkerConnection(userDataPath, { pid: 7104, startedBy: 'cli' })
        let ackedAt = 0
        ackingWorker(() => {
          ackedAt = Date.now()
        })
        const times = []
        let alive = true
        const t0 = Date.now()
        await runOnFakeClock(() =>
          stopWorkerLifecycle({
            userData: userDataPath,
            force: true,
            isProcessAlive: pid => pid === 7104 && alive,
            sendSignal: (_pid, signal) => {
              times.push([signal, Date.now() - t0])
              if (signal === 'SIGKILL') {
                alive = false
              }
            },
          }),
        )
        expect(times.map(([signal]) => signal)).toEqual(['SIGTERM', 'SIGKILL'])
        // The signal path's own five-second bound, counted from the acknowledgement.
        expect(times[0][1] - (ackedAt - t0)).toBeLessThan(5_500)
        expect(times[1][1] - times[0][1]).toBeLessThan(5_500)
      })

      it('gives up on a Worker that never answers the request after five seconds', async () => {
        const userDataPath = await createTempUserDataDir()
        await writeWorkerConnection(userDataPath, { pid: 7105, startedBy: 'cli' })
        installReachableWorkerFetch()
        const reachable = globalThis.fetch
        vi.stubGlobal(
          'fetch',
          vi.fn(async (input, init) => {
            const request = JSON.parse(String(init?.body ?? '{}'))
            if (request.id !== 'worker.shutdown') {
              return await reachable(input, init)
            }
            requestedAt = Date.now()
            return await new Promise((_resolve, reject) => {
              init.signal.addEventListener('abort', () => reject(new Error('aborted')))
            })
          }),
        )
        let requestedAt = 0
        let signalledAfter = -1
        let alive = true
        await runOnFakeClock(() =>
          stopWorkerLifecycle({
            userData: userDataPath,
            isProcessAlive: pid => pid === 7105 && alive,
            sendSignal: () => {
              signalledAfter = Date.now() - requestedAt
              alive = false
            },
          }),
        )
        expect(signalledAfter).toBeGreaterThanOrEqual(5_000)
        expect(signalledAfter).toBeLessThan(5_500)
      })

      it('treats a refused request as undelivered and signals at once, not after the budget', async () => {
        const userDataPath = await createTempUserDataDir()
        await writeWorkerConnection(userDataPath, { pid: 7106, startedBy: 'cli' })
        const requests = installStopAwareFetch({ envelopeError: true })
        let signalledAt = -1
        let alive = true
        await runOnFakeClock(() =>
          stopWorkerLifecycle({
            userData: userDataPath,
            isProcessAlive: pid => pid === 7106 && alive,
            sendSignal: () => {
              signalledAt = Date.now()
              alive = false
            },
          }),
        )
        // Counted from the request, not from the start: the fake clock also moves while the CLI
        // reads the profile from disk, which takes longer on a loaded CI runner.
        expect(requests).toHaveLength(1)
        const signalledAfter = signalledAt - requests[0].at
        expect(signalledAfter).toBeGreaterThanOrEqual(0)
        expect(signalledAfter).toBeLessThan(10_000)
      })
    })
  })
})
