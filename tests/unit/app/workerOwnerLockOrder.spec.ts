import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// Source-order pin. A started Worker cannot be probed from a unit or native spec without a full
// build, and reading the configuration leaves no trace a contender could observe, so the two
// halves of "the Worker holds the owner lock for its whole life" are pinned in main()'s source.
const source = readFileSync(resolve('src/app/worker/index.ts'), 'utf8')
const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

describe('Worker entry holds the profile owner lock for its whole life', () => {
  it('acquires the lock before its first configuration read or any server start', () => {
    const acquire = code.indexOf('await acquireWorkerSingleInstanceLock(')
    expect(acquire).toBeGreaterThan(-1)
    for (const later of [
      'readHomeWorkerConfigFile(',
      'startServer()',
      'registerControlSurfaceHttpServer(',
    ]) {
      const index = code.indexOf(later)
      expect(index, later).toBeGreaterThan(-1)
      expect(acquire, later).toBeLessThan(index)
    }
    expect(code.match(/await acquireWorkerSingleInstanceLock\(/g)).toHaveLength(1)
  })

  it('releases the lock only in the shutdown hook, after the server is disposed', () => {
    expect(code.match(/\block\.release\(/g)).toHaveLength(1)
    expect(code).toMatch(
      /createWorkerShutdown\(\s*\(\) => server\.dispose\(\),\s*\(\) => lock\.release\(\),?\s*\)/,
    )
  })
})
