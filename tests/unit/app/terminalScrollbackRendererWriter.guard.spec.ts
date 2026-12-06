import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createLegacyTerminalScrollbackWriter,
  writeLegacyTerminalScrollback,
  type LegacyScrollbackWritePermit,
} from '../../../src/contexts/workspace/presentation/renderer/utils/persistence/legacyTerminalScrollbackWriter'

const SRC = resolve('src')
const WRITER =
  'contexts/workspace/presentation/renderer/utils/persistence/legacyTerminalScrollbackWriter.ts'
const write = { nodeId: 'node-1', scrollback: 'rolling buffer' }

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

function deferred<T>() {
  let resolvePromise: (value: T) => void = () => undefined
  const promise = new Promise<T>(resolveValue => {
    resolvePromise = resolveValue
  })
  return { promise, resolve: resolvePromise }
}

describe('invariant I1 (#919): the renderer cannot upload a session-bound terminal beside the Worker', () => {
  it('has exactly three renderer modules that name the upload schedule', () => {
    const users = sourceFiles(SRC)
      .filter(file => /scheduleNodeScrollbackWrite/.test(readFileSync(file, 'utf8')))
      .map(file => relative(SRC, file).split(sep).join('/'))
      .toSorted()
    expect(users).toEqual([
      // The only upload of a session-bound node, behind the capability gate.
      WRITER,
      // The schedule itself (it also serves the close-time clear).
      'contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule.ts',
      // The upload of a node with no live session.
      'contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication.ts',
    ])
  })

  it('has exactly the known renderer modules that name the raw upload operation', () => {
    const users = ['app/renderer', 'contexts']
      .flatMap(dir => sourceFiles(join(SRC, dir)))
      .filter(file => /writeNodeScrollback/.test(readFileSync(file, 'utf8')))
      .map(file => relative(SRC, file).split(sep).join('/'))
      .toSorted()
    expect(users).toEqual([
      // The Web persistence API: the same operation over HTTP.
      'app/renderer/browser/browserOpenCoveApi.persistence.ts',
      // Names the operation in a cleanup test.
      'contexts/workspace/presentation/renderer/utils/nodeRuntimeCleanup.spec.ts',
      // The persistence port.
      'contexts/workspace/presentation/renderer/utils/persistence/port.ts',
      // The legacy-scrollback migration on read.
      'contexts/workspace/presentation/renderer/utils/persistence/read.ts',
      // The schedule behind the gated writer and the close-time clear.
      'contexts/workspace/presentation/renderer/utils/persistence/scrollbackSchedule.ts',
    ])
  })

  it('marks the writer and its callers as the registered compat path', () => {
    const publication = readFileSync(
      join(
        SRC,
        'contexts/workspace/presentation/renderer/utils/persistence/terminalScrollbackPublication.ts',
      ),
      'utf8',
    )
    expect(readFileSync(join(SRC, WRITER), 'utf8')).toContain(
      '@compat-file terminal-scrollback-renderer-writer',
    )
    expect(publication).toContain('@compat terminal-scrollback-renderer-writer')
  })

  it('refuses a write that holds a permit the gate did not mint', () => {
    const schedule = vi.fn()
    expect(() =>
      writeLegacyTerminalScrollback({} as LegacyScrollbackWritePermit, write, schedule),
    ).toThrow()
    expect(schedule).not.toHaveBeenCalled()
  })

  it('does not type-check a write without a permit', () => {
    // @ts-expect-error a bare write request is not a permit; only the capability gate mints one
    const attempt = () => writeLegacyTerminalScrollback(write, write, vi.fn())
    expect(attempt).toThrow()
  })

  it('mints no permit for a Worker that advertises the capability', async () => {
    const schedule = vi.fn()
    const writer = createLegacyTerminalScrollbackWriter({
      readCapabilities: async () => ({ features: { terminalScrollbackCheckpointV1: true } }),
      schedule,
    })
    await writer.publish(write)
    await writer.publish(write)
    expect(schedule).not.toHaveBeenCalled()
  })

  it.each([
    ['without the flag', { features: { terminalGeometryObservationV1: true } }],
    ['with the flag false', { features: { terminalScrollbackCheckpointV1: false } }],
    ['without any features', {}],
  ])('mints a permit for a Worker %s', async (_name, capabilities) => {
    const schedule = vi.fn()
    await createLegacyTerminalScrollbackWriter({
      readCapabilities: async () => capabilities,
      schedule,
    }).publish(write)
    expect(schedule).toHaveBeenCalledTimes(1)
  })

  it('uploads at once when there is no Control Surface to ask, and fails open without caching', async () => {
    const schedule = vi.fn()
    createLegacyTerminalScrollbackWriter({ schedule }).publish(write)
    expect(schedule).toHaveBeenCalledTimes(1)

    const readCapabilities = vi
      .fn()
      .mockRejectedValueOnce(new Error('unreachable'))
      .mockResolvedValue({ features: { terminalScrollbackCheckpointV1: true } })
    const writer = createLegacyTerminalScrollbackWriter({ readCapabilities, schedule })
    await writer.publish(write)
    expect(schedule).toHaveBeenCalledTimes(2)
    await writer.publish(write)
    expect(readCapabilities).toHaveBeenCalledTimes(2)
    expect(schedule).toHaveBeenCalledTimes(2)
  })

  it('holds a publish until the Worker answered, and asks once however many arrive meanwhile', async () => {
    const answer = deferred<unknown>()
    const readCapabilities = vi.fn(() => answer.promise)
    const schedule = vi.fn()
    const writer = createLegacyTerminalScrollbackWriter({ readCapabilities, schedule })

    const held = [writer.publish(write), writer.publish(write)]
    expect(schedule).not.toHaveBeenCalled()
    answer.resolve({ features: {} })
    await Promise.all(held)

    expect(readCapabilities).toHaveBeenCalledTimes(1)
    expect(schedule).toHaveBeenCalledTimes(2)
  })

  it('drops the answer when the Worker connection is lost or recovers, and ignores a late answer', async () => {
    let features: Record<string, unknown> = { terminalScrollbackCheckpointV1: true }
    const readCapabilities = vi.fn(async () => ({ features }))
    const schedule = vi.fn()
    const writer = createLegacyTerminalScrollbackWriter({ readCapabilities, schedule })
    await writer.publish(write)
    expect(schedule).not.toHaveBeenCalled()

    // The connection now reaches an older Worker: a cached "true" would lose its scrollback.
    writer.reset()
    features = {}
    await writer.publish(write)
    expect(schedule).toHaveBeenCalledTimes(1)

    const late = deferred<unknown>()
    const stale = createLegacyTerminalScrollbackWriter({
      readCapabilities: vi
        .fn()
        .mockReturnValueOnce(late.promise)
        .mockResolvedValue({ features: {} }),
      schedule,
    })
    const pending = stale.publish(write)
    stale.reset()
    late.resolve({ features: { terminalScrollbackCheckpointV1: true } })
    await pending
    await stale.publish(write)
    // The answer from before the reset never became the cached answer.
    expect(schedule).toHaveBeenCalledTimes(2)
  })

  it('B4: a publish held on the first query does not write after a clear scheduled meanwhile', async () => {
    const answer = deferred<unknown>()
    const schedule = vi.fn()
    let clears = 0
    const writer = createLegacyTerminalScrollbackWriter({
      readCapabilities: () => answer.promise,
      schedule,
      clearEpoch: () => clears,
    })

    const held = writer.publish(write)
    clears += 1
    answer.resolve({ features: {} })
    await held
    expect(schedule).not.toHaveBeenCalled()

    await writer.publish(write)
    expect(schedule).toHaveBeenCalledTimes(1)
  })
})
