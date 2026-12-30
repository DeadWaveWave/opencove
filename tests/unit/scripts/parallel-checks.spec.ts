import { spawn } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { expandChecks, runChecks } from '../../../scripts/lib/parallel-checks.mjs'

const runner = resolve(import.meta.dirname, '../../../scripts/run-checks.mjs')

describe('expandChecks', () => {
  const scripts = {
    a: 'node a.mjs',
    b: 'node b.mjs',
    c: 'node c.mjs',
    group: 'node scripts/run-checks.mjs a b',
    loop: 'node scripts/run-checks.mjs a loop',
  }

  it('replaces a script that calls the runner by its own checks, each once', () => {
    expect(expandChecks(scripts, ['c', 'group', 'b'])).toEqual([
      { name: 'c', command: 'node c.mjs' },
      { name: 'a', command: 'node a.mjs' },
      { name: 'b', command: 'node b.mjs' },
    ])
  })

  it('refuses an unknown script instead of checking less than asked', () => {
    expect(() => expandChecks(scripts, ['a', 'missing'])).toThrow('no script named "missing"')
    expect(() => expandChecks(scripts, ['loop'])).toThrow('"loop" runs itself')
  })
})

describe('runChecks', () => {
  it('runs all checks within the limit, prints each as one block and names the failures', async () => {
    const written: string[] = []
    let running = 0
    let mostRunning = 0
    const failures = await runChecks({
      checks: ['a', 'b', 'c', 'd', 'e'].map(name => ({ name, command: name })),
      concurrency: 2,
      run: async ({ name }) => {
        running += 1
        mostRunning = Math.max(mostRunning, running)
        await new Promise(resolveTurn => setImmediate(resolveTurn))
        running -= 1
        return { exitCode: name === 'b' || name === 'd' ? 3 : 0, output: `${name} says\nhello\n` }
      },
      write: text => written.push(text),
    })

    expect(failures).toEqual(['b', 'd'])
    expect(mostRunning).toBe(2)
    expect(written).toHaveLength(6)
    expect(written[1]).toMatch(/^\[checks\] b FAILED with exit code 3 \(.*\)\nb says\nhello\n\n$/)
    expect(written.at(-1)).toMatch(/^\[checks\] 2 of 5 FAILED in .*: b, d\n$/)
  })
})

describe('run-checks.mjs', () => {
  let directory = ''
  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'opencove-checks-'))
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({
        scripts: {
          good: `node -e "console.log('good output')"`,
          bad: `node -e "console.error('bad output'); process.exit(4)"`,
          // Windows does not know this command, which has to fail as well.
          killed: 'kill -9 $$',
        },
      }),
    )
  })
  afterEach(() => rm(directory, { recursive: true, force: true }))

  const run = (names: string[]) =>
    new Promise<{ code: number | null; output: string }>(resolveRun => {
      const child = spawn(process.execPath, [runner, ...names], { cwd: directory })
      let output = ''
      child.stdout.on('data', chunk => {
        output += chunk
      })
      child.on('close', code => resolveRun({ code, output }))
    })

  it('exits with 1 when one check fails, after the others have finished', async () => {
    const result = await run(['bad', 'good'])
    expect(result.code).toBe(1)
    expect(result.output).toContain('bad output')
    expect(result.output).toContain('good output')
    expect(result.output).toMatch(/1 of 2 FAILED in .*: bad\n$/)
  })

  // What the system does to a check when the memory runs out: there is no exit code to read.
  it('counts a check that was killed as failed', async () => {
    const result = await run(['killed', 'good'])
    expect(result.code).toBe(1)
    expect(result.output).toMatch(/1 of 2 FAILED in .*: killed\n$/)
  })

  it('exits with 0 when every check passes and not with 0 when it was asked for nothing', async () => {
    expect((await run(['good'])).code).toBe(0)
    expect((await run([])).code).toBe(2)
  })
})
