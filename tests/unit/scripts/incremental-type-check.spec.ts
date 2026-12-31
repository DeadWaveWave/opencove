import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

const TSC = resolve(import.meta.dirname, '../../../node_modules/typescript/bin/tsc')

// `pnpm check` and `pnpm test-types:check` keep what they checked before and read only what a change
// can reach. The preload API reaches its users through `declare global`, without an import.
// TypeScript 7.0.2 lost sight of such a change: the local gate stayed green on code that CI, which
// starts without that memory, refused.
describe('the compiler of the local gate, with the memory of its last run', () => {
  let root = ''

  afterEach(() => rmSync(root, { recursive: true, force: true }))

  let edits = 0
  function writeApi(file: string, method: string): void {
    const path = join(root, 'src', file)
    writeFileSync(
      path,
      `export interface Api { ${method}: string }\ndeclare global { var bridge: { api: Api } }\n`,
    )
    // `tsc -b` compares times, and a test edits within the clock tick in which the last run ended.
    edits += 1
    const time = new Date(Date.now() + edits * 1_000)
    utimesSync(path, time, time)
  }

  function check(): string {
    const { stdout, error } = spawnSync(process.execPath, [TSC, '-b', '--noEmit'], {
      cwd: root,
      encoding: 'utf8',
    })
    expect(error).toBeUndefined()
    return stdout
  }

  it.each(['api.d.ts', 'api.ts'])(
    'finds the users of a global that a change in %s breaks',
    file => {
      root = mkdtempSync(join(tmpdir(), 'opencove-incremental-'))
      mkdirSync(join(root, 'src'))
      writeFileSync(
        join(root, 'tsconfig.json'),
        JSON.stringify({
          compilerOptions: { composite: true, strict: true, skipLibCheck: true, types: [] },
          include: ['src'],
        }),
      )
      writeFileSync(join(root, 'src/use.ts'), 'export const read = () => bridge.api.clipboard\n')
      writeApi(file, 'clipboard')
      expect(check()).toBe('')

      writeApi(file, 'pasteboard')
      expect(check()).toContain('src/use.ts')

      writeApi(file, 'clipboard')
      expect(check()).toBe('')
    },
    30_000,
  )
})
