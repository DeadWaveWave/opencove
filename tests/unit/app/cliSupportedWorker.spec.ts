// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import type { CliIo } from '../../../src/app/cli/core/io'
import { run } from '../../../src/app/cli/core/run'
import { requireSupportedWorker } from '../../../src/app/cli/core/supportedWorker'
import { OWN_VERSION } from '../../../src/shared/contracts/controlSurface/clientVersion'
import { startWorkerOfVersion, type WorkerOfVersion } from '../../support/workerOfVersion'

let worker: WorkerOfVersion
afterEach(async () => await worker.close())

/** `recorded`: the version in the connection file of the profile; else the address is given. */
function cli(recorded?: string | null) {
  let out = ''
  let err = ''
  const { hostname, port, token } = worker.connection
  const file = JSON.stringify({
    version: 1,
    hostname,
    port,
    token,
    pid: 123,
    createdAt: '2026-01-01',
    startedBy: 'cli',
    ...(recorded === null ? {} : { appVersion: recorded }),
  })
  const io: CliIo = {
    stdout: { write: text => void (out += text) },
    stderr: { write: text => void (err += text) },
    env:
      recorded === undefined
        ? { OPENCOVE_CONTROL_URL: worker.url, OPENCOVE_CONTROL_TOKEN: token }
        : {},
    fetch,
    now: Date.now,
    readTextFile: async path => {
      if (path.endsWith('worker-control-surface.json')) {
        return file
      }
      throw new Error('missing')
    },
    readStdinText: async () => '',
    defaultProfiles: () => ({ primary: '/profile', others: [] }),
    isProcessAlive: () => true,
    requireSupportedWorker,
  }
  return {
    run: (...args: string[]) => run(args, io),
    out: () => out,
    error: () => JSON.parse(err).error as Record<string, unknown>,
  }
}

const writes = ['space', 'create', '--project', 'project-1', '--name', 'New']

describe('the CLI and the version of the Worker', () => {
  it.each([[writes], [['ping']], [['node', 'list']], [['events', '--count', '1']]])(
    'refuses an old Worker at an address before %j',
    async args => {
      worker = await startWorkerOfVersion('0.5.3')
      const f = cli()
      expect(await f.run(...args)).toBe(5)
      expect(f.out()).toBe('')
      expect(f.error()).toMatchObject({
        code: 'common.protocol_incompatible',
        retryable: false,
        details: {
          reason: 'worker_too_old',
          worker: worker.url,
          workerVersion: '0.5.3',
          ownVersion: OWN_VERSION,
        },
      })
      expect(f.error().message).toContain(`install OpenCove ${OWN_VERSION} where it runs`)
      expect(worker.operations()).toEqual(['system.capabilities'])
    },
  )

  it.each([['0.5.3'], [null]])(
    'refuses the Worker of the profile when it is old (its file says %s)',
    async recorded => {
      worker = await startWorkerOfVersion(recorded)
      const f = cli(recorded)
      expect(await f.run(...writes)).toBe(5)
      expect(f.error()).toMatchObject({ details: { worker: null, workerVersion: recorded } })
      expect(f.error().message).toContain('run opencove worker stop')
      expect(worker.operations()).toEqual(['system.capabilities'])
    },
  )

  it('asks a Worker again whose file is left over from an older one', async () => {
    worker = await startWorkerOfVersion('0.7.0')
    expect(await cli('0.5.3').run('ping')).toBe(0)
    expect(worker.operations()).toEqual(['system.capabilities', 'system.ping'])
  })

  it('needs no request when the file of the profile names a supported version', async () => {
    worker = await startWorkerOfVersion('0.6.0')
    expect(await cli('0.6.0').run('ping')).toBe(0)
    expect(worker.operations()).toEqual(['system.ping'])
  })

  it.each([['0.6.0'], ['0.7.0'], ['0.7.0-nightly.20261230.1'], ['1.0.0']])(
    'works with a Worker at an address that runs %s',
    async version => {
      worker = await startWorkerOfVersion(version)
      expect(await cli().run('ping')).toBe(0)
      expect(worker.operations()).toEqual(['system.capabilities', 'system.ping'])
    },
  )

  it('says that nothing answers when the Worker is gone, not that it is old', async () => {
    worker = await startWorkerOfVersion('0.5.3')
    await worker.close()
    const f = cli('0.5.3')
    expect(await f.run('ping')).toBe(3)
    expect(f.error()).toMatchObject({ code: 'context.unreachable', retryable: true })
  })

  it('sends its own version with every request, a stream included', async () => {
    worker = await startWorkerOfVersion('0.7.0')
    await cli().run('ping')
    await cli().run('events', '--count', '1')
    expect(worker.operations().some(what => what.startsWith('/events'))).toBe(true)
    for (const { what, headers } of worker.asked) {
      expect([what, headers['x-opencove-client-version']]).toEqual([what, OWN_VERSION])
    }
  })
})
