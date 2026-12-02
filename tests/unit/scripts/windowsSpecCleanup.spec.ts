import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// On Windows a file that a test just ran (a copied node.exe, a launcher) can stay locked for a
// moment after its process exits, so deleting the scratch tree fails with EBUSY or EPERM (#879).
// Node retries those errors itself when the removal passes maxRetries; every recursive removal in a
// Windows-only spec must do so.
const root = resolve(import.meta.dirname, '../../..')

function windowsSpecFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : windowsSpecFiles(path)
    }
    return /\.windows\.spec\.ts$/.test(entry.name) ? [path] : []
  })
}

export function recursiveRemovalsWithoutRetries(source: string): string[] {
  const calls = source.match(/\brm(?:Sync)?\((?:[^()]|\([^()]*\))*\)/g) ?? []
  return calls.filter(call => /recursive:\s*true/.test(call) && !/maxRetries:/.test(call))
}

describe('Windows-only spec cleanup', () => {
  it('finds a recursive removal without retries and accepts one with them', () => {
    expect(
      recursiveRemovalsWithoutRetries(
        'afterAll(() => rmSync(dir, { recursive: true, force: true }))',
      ),
    ).toHaveLength(1)
    expect(
      recursiveRemovalsWithoutRetries(
        'await rm(join(a, b), { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })',
      ),
    ).toEqual([])
    expect(recursiveRemovalsWithoutRetries('rmSync(file)')).toEqual([])
  })

  it('every recursive removal in a *.windows.spec.ts retries locked files', () => {
    const offenders = windowsSpecFiles(join(root, 'tests')).flatMap(file =>
      recursiveRemovalsWithoutRetries(readFileSync(file, 'utf8')).map(
        call => `${relative(root, file)}: ${call}`,
      ),
    )
    expect(offenders).toEqual([])
  })
})
