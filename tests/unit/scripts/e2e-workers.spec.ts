import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveE2EWorkers } from '../../../scripts/lib/e2e-workers.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')

describe('resolveE2EWorkers', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['0', 1],
    ['-2', 1],
    ['x', 1],
    ['1.5', 1],
    ['1', 1],
    [' 2 ', 2],
    ['3', 3],
  ])('maps OPENCOVE_E2E_WORKERS=%j to %i', (rawValue, expected) => {
    expect(resolveE2EWorkers(rawValue)).toBe(expected)
  })

  it('is the worker count of the Electron config, which defaults to one', async () => {
    const source = await readFile(resolve(rootDir, 'playwright.config.ts'), 'utf8')
    expect(source).toContain('resolveE2EWorkers(process.env.OPENCOVE_E2E_WORKERS)')
    expect(source).toContain('workers: e2eWorkers')
  })
})
