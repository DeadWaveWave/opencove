import { expect, test } from '@playwright/test'
import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { withWorker } from './fixture'

const home = { projectId: 'home-project', spaceId: 'home-space', nodeId: 'home-node' }
const ownProject = 'own-project'
const ownSpace = 'own-space'
const ownNote = 'own-note'

test.skip(process.platform === 'win32', 'The probe script is POSIX shell')

test('a terminal that runs for another Worker is told so, and reaches nothing of this Worker canvas', async () => {
  await withWorker(async worker => {
    await worker.seed(
      ownProject,
      [
        {
          id: ownNote,
          title: 'Own note',
          position: { x: 0, y: 0 },
          width: 320,
          height: 220,
          kind: 'note',
          task: { text: 'private to this Worker' },
        },
      ],
      [
        {
          id: ownSpace,
          name: 'Own',
          directoryPath: worker.workspace,
          nodeIds: [ownNote],
          rect: { x: 0, y: 0, width: 1600, height: 1000 },
        },
      ],
    )
    const out = join(worker.root, 'delegated')
    await mkdir(out)
    const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`
    const script = [
      `out=${quote(out)}`,
      `env | grep '^OPENCOVE_' | sed 's/TOKEN=.*/TOKEN=<set>/' | sort > "$out/env.txt"`,
      'run() { name=$1; shift; opencove "$@" > "$out/$name.out" 2> "$out/$name.err"; echo $? > "$out/$name.exit"; }',
      'run whoami whoami -o json',
      'run nodeList node list -o json',
      `run nodeGet node get --node ${ownNote} -o json`,
      `run fsStat fs stat --uri ${quote(pathToFileURL(worker.workspace).href)} -o json`,
      'touch "$out/done"',
      'sleep 30',
    ].join('\n')
    const spawned = await worker.invoke<{ sessionId: string }>('pty.spawn', {
      cwd: worker.workspace,
      command: '/bin/sh',
      args: ['-c', script],
      workerSpawnIdentity: home,
    })
    expect(spawned.sessionId).toBeTruthy()
    await expect
      .poll(
        () =>
          readFile(join(out, 'done')).then(
            () => true,
            () => false,
          ),
        { timeout: 60_000 },
      )
      .toBe(true)
    const read = (name: string) => readFile(join(out, name), 'utf8')

    const env = await read('env.txt')
    expect(env).toContain(`OPENCOVE_PROJECT_ID=${home.projectId}`)
    expect(env).toContain(`OPENCOVE_NODE_ID=${home.nodeId}`)
    expect(env).toContain('OPENCOVE_CONTROL_TOKEN=<set>')
    expect(env).toMatch(/OPENCOVE_CONTROL_URL=http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d+/)

    expect((await read('whoami.exit')).trim()).toBe('0')
    expect(JSON.parse(await read('whoami.out'))).toMatchObject({
      caller: 'session-grant',
      nodeId: home.nodeId,
      canvasReachable: false,
    })

    for (const name of ['nodeList', 'nodeGet']) {
      expect((await read(`${name}.exit`)).trim(), name).toBe('4')
      expect(await read(`${name}.out`), name).toBe('')
      const error = JSON.parse(await read(`${name}.err`)).error
      expect(error, name).toMatchObject({
        code: 'common.forbidden',
        details: { reason: 'canvas_unreachable' },
      })
      expect(error.message, name).toContain('another Worker')
      expect(JSON.stringify(error), name).not.toContain('private to this Worker')
    }

    expect((await read('fsStat.exit')).trim()).toBe('0')
    expect(JSON.parse(await read('fsStat.out'))).toMatchObject({ kind: 'directory' })
  })
})
