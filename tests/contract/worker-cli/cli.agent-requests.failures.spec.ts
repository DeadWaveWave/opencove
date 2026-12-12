import { expect, test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdir, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { listNodes, prepareRequestWorker, rect, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Run the tests in Broken" when the terminal cannot start: nothing is created, retry is safe', async () => {
  let broken = ''
  await withAgentRequest(
    {
      extraSpaces: [
        {
          id: 'broken',
          name: 'Broken',
          // Read at seed time, after prepare has created the folder.
          get directoryPath() {
            return broken
          },
          nodeIds: [],
          rect: rect(0, 1600, 800, 600),
        },
      ],
    },
    async ({ worker, cli }) => {
      const before = (await listNodes(worker)).map(node => node.id)
      for (const [args, code, message] of [
        [
          ['terminal', 'run', 'npm test', '--space', 'Broken'],
          'terminal.spawn_failed',
          'The terminal could not be started; nothing was created.',
        ],
        [
          ['node', 'create', 'terminal', '--space', 'Broken'],
          'terminal.spawn_failed',
          'The terminal could not be started; nothing was created.',
        ],
        [
          ['node', 'create', 'agent', '--space', 'Broken', '--prompt', 'Review the open change'],
          'agent.launch_failed',
          'The agent could not be started; nothing was created.',
        ],
      ] as const) {
        const result = await cli.run([...args])
        expect(result.status, result.stderr).toBe(1)
        expect(result.error()).toMatchObject({
          code,
          message: expect.stringContaining(message),
          retryable: true,
          details: { created: false },
        })
        expect((await listNodes(worker)).map(node => node.id)).toEqual(before)
      }
    },
    {
      prepare: async root => {
        broken = join(root, 'broken')
        await mkdir(broken)
        return {
          ...(await prepareRequestWorker(root)),
          OPENCOVE_TEST_PTY_SPAWN_FAILURE_CWD: broken,
        }
      },
    },
  )
})

test('"Install the clock plugin again from Git" is refused like a directory install and leaves no copy', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const plugin = join(worker.root, 'clock')
    await mkdir(plugin)
    const manifest = {
      apiVersion: 1,
      id: 'sample-clock',
      version: '1.0.0',
      displayName: 'Clock',
      description: 'Fixture',
      view: { entry: 'index.html' },
    }
    await writeFile(join(plugin, 'opencove.plugin.json'), JSON.stringify(manifest))
    await writeFile(join(plugin, 'index.html'), '<html><body>clock</body></html>')
    // An absolute path ending in .git is a Git source for both spellings.
    const repository = join(worker.root, 'clock.git')
    await mkdir(repository)
    await writeFile(join(repository, 'opencove.plugin.json'), JSON.stringify(manifest))
    await writeFile(join(repository, 'index.html'), '<html><body>clock from git</body></html>')
    const git = (...args: string[]) =>
      execFileSync('git', ['-C', repository, ...args], { stdio: 'ignore' })
    git('init', '-b', 'main')
    git('add', '--all')
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '-m', 'init')
    const artifacts = () => readdir(join(worker.profile, 'plugins', 'artifacts'))

    const installed = await cli.run(['plugin', 'install', plugin])
    expect(installed.status, installed.stderr).toBe(0)
    expect(installed.json()).toMatchObject({ changed: true, id: 'sample-clock' })
    const published = await artifacts()
    for (let attempt = 0; attempt < 2; attempt++) {
      const again = await cli.run(['plugin', 'install', plugin])
      expect(again.json()).toMatchObject({ changed: false })
    }

    for (const args of [
      ['plugin', 'install-git', repository],
      ['plugin', 'install', repository],
    ]) {
      const refused = await cli.run(args)
      expect(refused.status, refused.stderr).toBe(1)
      expect(refused.error()).toMatchObject({
        code: 'plugin.operation_failed',
        message:
          'Plugin sample-clock is already installed with different code or from another source. Reload applies source changes. Nothing was changed.',
        next: ['opencove plugin reload sample-clock'],
        details: { reason: 'plugin_already_installed', pluginId: 'sample-clock' },
      })
    }
    expect(await artifacts()).toEqual(published)

    // A build step runs repository scripts: only for a person, refused before any clone.
    const build = await cli.run(['plugin', 'install', repository, '--build', 'npm'])
    expect(build.status, build.stderr).toBe(4)
    expect(build.error()).toMatchObject({
      code: 'common.forbidden',
      message: expect.stringMatching(
        /^This plugin needs a build step \(npm run build\);.*Nothing was installed\.$/,
      ),
      next: [
        expect.stringMatching(/^git clone .*clock\.git clock$/),
        'npm --prefix clock ci --ignore-scripts',
        'npm --prefix clock run build',
        'opencove plugin install clock',
      ],
    })
    expect(await artifacts()).toEqual(published)
  })
})
