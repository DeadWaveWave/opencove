import { expect, test } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { CreateNodeResult } from '../../../src/shared/contracts/dto/nodeControl'
import { createCommandPlugin } from '../../e2e/plugins.commands.helpers'
import { grantedAgentCli, writeLineageAgentStub } from '../../support/cliLineageAgent'
import { withWorker, type WorkerFixture } from './fixture'
import { ready } from './lineage.helpers'

const projectId = 'plugin-authority-project'

function personCli(worker: WorkerFixture, args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCOVE_')),
  )
  const result = spawnSync(
    process.execPath,
    [
      resolve('out/cli/opencove.mjs'),
      ...args,
      '--endpoint',
      worker.endpoint(),
      '--token',
      worker.token,
    ],
    { env, encoding: 'utf8', timeout: 60_000 },
  )
  return { code: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('an operator agent manages a plugin it cannot start; a person enables it', async () => {
  test.setTimeout(180_000)
  const plugin = await createCommandPlugin('single')
  const manifestPath = join(plugin.directory, 'opencove.plugin.json')
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  manifest.contributes.preferences = [
    { id: 'interval', title: 'Interval', type: 'number', default: 10, minimum: 1, maximum: 60 },
  ]
  await writeFile(manifestPath, JSON.stringify(manifest))
  try {
    await withWorker(
      async worker => {
        await worker.seed(projectId, [], [], {
          defaultProvider: 'claude-code',
          agentControlLevel: 'operator',
        })
        const agent = (
          await worker.invoke<CreateNodeResult>('node.create', {
            kind: 'agent',
            projectId,
            title: 'Plugin operator',
            data: { provider: 'claude-code', prompt: '' },
          })
        ).node
        await ready(worker, agent)
        const asAgent = async (...args: string[]) => {
          const result = await grantedAgentCli(worker.root, agent.id, ['plugin', ...args])
          return { ...result, json: () => JSON.parse(result.stdout) }
        }
        const state = async () =>
          JSON.parse(personCli(worker, ['plugin', 'get', plugin.id]).stdout).plugin as {
            enabled: boolean
            status: string
          }

        // Installed by an agent: present, but its code is not running.
        const installed = await asAgent('install', plugin.directory)
        expect(installed.code, installed.stderr).toBe(0)
        expect(installed.json()).toMatchObject({
          id: plugin.id,
          enabled: false,
          status: 'disabled',
          running: false,
          waitingFor: 'person',
          message: expect.stringContaining('Settings → Plugins'),
        })
        // The facts to act on come first; the manifest stays in plugin get.
        expect(Object.keys(installed.json())[0]).toBe('changed')
        expect(installed.json()).toMatchObject({ changed: true })
        expect(installed.json()).not.toHaveProperty('commands')

        const notRunning = await asAgent('run', plugin.id, 'inspect')
        expect(notRunning.code).toBe(1)
        expect(JSON.parse(notRunning.stderr).error).toMatchObject({
          message: `Plugin ${plugin.id} is disabled; a person enables it in OpenCove under Settings → Plugins. Nothing was changed.`,
          details: { reason: 'plugin_disabled', pluginId: plugin.id, requires: 'person' },
        })

        const again = await asAgent('install', plugin.directory)
        expect(again.code, again.stderr).toBe(0)
        expect(again.json()).toMatchObject({ changed: false, waitingFor: 'person' })

        const enable = await asAgent('enable', plugin.id)
        expect(enable.code).toBe(4)
        expect(JSON.parse(enable.stderr).error.message).toContain(
          'only a person can enable a plugin, in OpenCove under Settings → Plugins',
        )
        expect(await state()).toMatchObject({ enabled: false })

        // The person enables it.
        const enabled = personCli(worker, ['plugin', 'enable', plugin.id])
        expect(enabled.code, enabled.stderr).toBe(0)
        expect(await state()).toMatchObject({ enabled: true, status: 'ready' })

        const commands = await asAgent('commands', plugin.id)
        expect(commands.code, commands.stderr).toBe(0)
        expect(commands.json().commands).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              id: 'inspect',
              run: `opencove plugin run ${plugin.id} inspect`,
            }),
          ]),
        )
        const ran = await asAgent('run', plugin.id, 'inspect')
        expect(ran.code, ran.stderr).toBe(0)
        expect(ran.json()).toMatchObject({ pluginId: plugin.id })

        const set = await asAgent('prefs', 'set', plugin.id, 'interval', '30')
        expect(set.code, set.stderr).toBe(0)
        expect(set.json()).toEqual({
          changed: true,
          pluginId: plugin.id,
          key: 'interval',
          value: 30,
          warnings: [],
        })
        const read = await asAgent('prefs', 'get', plugin.id, 'interval')
        expect(read.json()).toMatchObject({ value: 30, type: 'number' })

        // Code changes to an enabled plugin stay with the person.
        const reload = await asAgent('reload', plugin.id)
        expect(reload.code).toBe(4)
        expect(JSON.parse(reload.stderr).error.message).toContain(
          `Disable it first with opencove plugin disable ${plugin.id}`,
        )

        const disabled = await asAgent('disable', plugin.id)
        expect(disabled.code, disabled.stderr).toBe(0)
        expect(disabled.json()).toMatchObject({ changed: true, enabled: false })
        expect(await state()).toMatchObject({ enabled: false })
        const disabledAgain = await asAgent('disable', plugin.id)
        expect(disabledAgain.json()).toMatchObject({ changed: false, enabled: false })
        const reloaded = await asAgent('reload', plugin.id)
        expect(reloaded.code, reloaded.stderr).toBe(0)
        expect(await state()).toMatchObject({ enabled: false })

        // At the Collaborator level the configure operations name the Operator level.
        const level = personCli(worker, ['settings', 'set', 'agentControlLevel', 'collaborator'])
        expect(level.code, level.stderr).toBe(0)
        const refused = await asAgent('uninstall', plugin.id)
        expect(refused.code).toBe(4)
        expect(JSON.parse(refused.stderr).error.message).toContain('Operator agent control level')

        personCli(worker, ['settings', 'set', 'agentControlLevel', 'operator'])
        const removed = await asAgent('uninstall', plugin.id)
        expect(removed.code, removed.stderr).toBe(0)
        expect(removed.json()).toEqual({ changed: true, id: plugin.id, warnings: [] })
        const missing = await asAgent('uninstall', plugin.id)
        expect(missing.code).toBe(1)
        expect(JSON.parse(missing.stderr).error).toMatchObject({
          code: 'plugin.not_found',
          next: ['opencove plugin list'],
        })
        expect(JSON.parse(personCli(worker, ['plugin', 'list']).stdout)).toMatchObject({
          plugins: [],
        })
      },
      {
        agentSessionScenario: 'claude-prompt-strict',
        prepare: async root => ({
          OPENCOVE_TEST_AGENT_STUB_SCRIPT: await writeLineageAgentStub(root),
        }),
      },
    )
  } finally {
    await rm(plugin.directory, { recursive: true, force: true })
  }
})
