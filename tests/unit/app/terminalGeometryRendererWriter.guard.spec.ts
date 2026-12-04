import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  createLegacyTerminalGeometryWriter,
  writeLegacyTerminalGeometry,
  type LegacyGeometryWritePermit,
} from '../../../src/app/renderer/shell/hooks/legacyTerminalGeometryWriter'

const SRC = resolve('src')
const WRITER = 'app/renderer/shell/hooks/legacyTerminalGeometryWriter.ts'
const event = { sessionId: 's', cols: 100, rows: 30 }

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap(name => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) {
      return sourceFiles(path)
    }
    return /\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts') ? [path] : []
  })
}

describe('invariant I1 (#913): the renderer cannot write live terminal geometry beside the Worker', () => {
  it('has exactly one renderer module that applies a live geometry patch, and it is the compat writer', () => {
    const users = sourceFiles(SRC)
      .filter(file => /updateWorkspacesWithTerminalGeometry/.test(readFileSync(file, 'utf8')))
      .map(file => relative(SRC, file).split(sep).join('/'))
      .toSorted()
    expect(users).toEqual([
      // The compat writer that applies the patch, and the builder it uses.
      'app/renderer/shell/hooks/legacyTerminalGeometryWriter.ts',
      'app/renderer/shell/hooks/updateWorkspacesWithTerminalGeometry.ts',
    ])
  })

  it('marks the writer as the registered compat path', () => {
    expect(readFileSync(join(SRC, WRITER), 'utf8')).toContain(
      '@compat-file terminal-geometry-renderer-writer',
    )
    expect(
      readFileSync(join(SRC, 'app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync.ts'), 'utf8'),
    ).toContain('@compat terminal-geometry-renderer-writer')
  })

  it('refuses a write that holds a permit the gate did not mint', () => {
    const apply = vi.fn()
    expect(() =>
      writeLegacyTerminalGeometry({} as LegacyGeometryWritePermit, event, apply),
    ).toThrow()
    expect(apply).not.toHaveBeenCalled()
  })

  it('does not type-check a write without a permit', () => {
    // @ts-expect-error a bare geometry event is not a permit; only the capability gate mints one
    const attempt = () => writeLegacyTerminalGeometry(event, event, vi.fn())
    expect(attempt).toThrow()
  })

  it('mints no permit for a Worker that advertises the capability', async () => {
    const apply = vi.fn()
    const writer = createLegacyTerminalGeometryWriter({
      readCapabilities: async () => ({ features: { terminalGeometryObservationV1: true } }),
      apply,
    })
    await writer.onGeometry(event)
    await writer.onGeometry(event)
    expect(apply).not.toHaveBeenCalled()
  })

  it.each([
    ['without the flag', { features: { agentExitObservationV1: true } }],
    ['with the flag false', { features: { terminalGeometryObservationV1: false } }],
    ['without any features', {}],
  ])('mints a permit for a Worker %s', async (_name, capabilities) => {
    const apply = vi.fn()
    await createLegacyTerminalGeometryWriter({
      readCapabilities: async () => capabilities,
      apply,
    }).onGeometry(event)
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('writes at once when there is no Control Surface to ask, and falls back when the query fails', async () => {
    const apply = vi.fn()
    createLegacyTerminalGeometryWriter({ apply }).onGeometry(event)
    expect(apply).toHaveBeenCalledTimes(1)
    await createLegacyTerminalGeometryWriter({
      readCapabilities: async () => {
        throw new Error('unreachable')
      },
      apply,
    }).onGeometry(event)
    expect(apply).toHaveBeenCalledTimes(2)
  })

  it('asks the Worker once however many geometries arrive while it is unknown', async () => {
    const readCapabilities = vi.fn(async () => ({ features: {} }))
    const apply = vi.fn()
    const writer = createLegacyTerminalGeometryWriter({ readCapabilities, apply })
    await Promise.all([writer.onGeometry(event), writer.onGeometry(event)])
    writer.onGeometry(event)
    expect(readCapabilities).toHaveBeenCalledTimes(1)
    expect(apply).toHaveBeenCalledTimes(3)
  })
})
