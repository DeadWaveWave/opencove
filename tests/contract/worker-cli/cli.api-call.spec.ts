import { execFile } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect, test } from '@playwright/test'
import { withWorker, type WorkerFixture } from './fixture'

test.setTimeout(120_000)

const BYTES_NOTICE = 'This form will change to base64. Use --bytes base64.\n'

function api(worker: WorkerFixture, args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCOVE_')),
  )
  const connection = ['--endpoint', worker.endpoint(), '--token', worker.token]
  return new Promise<{ exit: number; stdout: string; stderr: string }>(done => {
    const child = execFile(
      process.execPath,
      [resolve('out/cli/opencove.mjs'), 'api', ...args, ...connection],
      { env, maxBuffer: 256 * 1024 * 1024 },
      (_error, stdout, stderr) => done({ exit: child.exitCode ?? -1, stdout, stderr }),
    )
  })
}

const call = (worker: WorkerFixture, id: string, input: unknown, ...options: string[]) =>
  api(worker, ['call', id, '--input', JSON.stringify(input), ...options])

test('refused input exits 2 and names the problem; a refusal of the operation exits 1', async () => {
  await withWorker(async worker => {
    const missing = pathToFileURL(join(worker.workspace, 'missing')).href
    const folder = pathToFileURL(worker.workspace).href
    const refused: [string, unknown, string][] = [
      ['session.stopNode', { nodeId: 'n', agentOnly: true }, 'common.invalid_input'],
      ['plugin.details', { pluginId: '' }, 'plugin.operation_failed'],
      ['filesystem.readDirectory', { uri: folder, maxEntries: 0 }, 'common.invalid_input'],
      ['filesystem.readFileText', { uri: folder, maxBytes: 0 }, 'common.invalid_input'],
      ['space.list', ['project-x'], 'common.invalid_input'],
      ['worktree.list', { projectId: 5 }, 'common.invalid_input'],
    ]
    for (const [id, input, code] of refused) {
      // eslint-disable-next-line no-await-in-loop -- One Worker answers one CLI at a time.
      const { exit, stdout, stderr } = await call(worker, id, input)
      expect({ id, exit, stdout }, stderr).toEqual({ id, exit: 2, stdout: '' })
      expect(JSON.parse(stderr).error, id).toMatchObject({ code })
      expect(stderr, id).not.toContain('Error: ')
    }

    const failed = await call(worker, 'filesystem.readDirectory', { uri: missing })
    expect(failed.exit, failed.stderr).toBe(1)

    // The input is right, the terminal has ended: nothing to correct in the input.
    await worker.seed('project')
    const terminal = await worker.createTerminal('project')
    await worker.invoke('session.stopNode', terminal)
    await expect
      .poll(async () => {
        const typed = await call(worker, 'session.writeNode', { ...terminal, data: 'x' })
        return { exit: typed.exit, code: typed.stderr && JSON.parse(typed.stderr).error.code }
      })
      .toEqual({ exit: 1, code: 'terminal.write_failed' })
  })
})

test('--bytes base64 prints a file above 40 MB; the earlier form says that it will change', async () => {
  await withWorker(async worker => {
    const uriOf = (name: string) => pathToFileURL(join(worker.workspace, name)).href
    const large = randomBytes(45 * 1024 * 1024)
    const small = Buffer.from([0, 255, 128, 10])
    await writeFile(join(worker.workspace, 'large.bin'), large)
    await writeFile(join(worker.workspace, 'small.bin'), small)
    const read = (name: string, ...options: string[]) =>
      call(worker, 'filesystem.readFileBytes', { uri: uriOf(name) }, ...options)

    const base64 = await read('large.bin', '--bytes', 'base64')
    expect({ exit: base64.exit, stderr: base64.stderr }).toEqual({ exit: 0, stderr: '' })
    const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
    expect(hash(Buffer.from(JSON.parse(base64.stdout).bytes.base64, 'base64'))).toBe(hash(large))

    expect(await read('small.bin')).toEqual({
      exit: 0,
      stdout: '{"bytes":{"0":0,"1":255,"2":128,"3":10}}\n',
      stderr: BYTES_NOTICE,
    })
  })
})
