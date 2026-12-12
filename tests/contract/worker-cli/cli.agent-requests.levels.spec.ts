import { rm } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { createCommandPlugin } from '../../e2e/plugins.commands.helpers'
import { cli as shellCommand } from '../../support/cliSessionGrant'
import {
  MAIN,
  persistedProject,
  persistedSettings,
  personCli,
  projectId,
  withAgentRequest,
} from './agent-requests.helpers'
import { terminalCommand } from './terminal'

test.setTimeout(120_000)

test('"Make the terminal font bigger": refused at Collaborator naming Operator, works at Operator', async () => {
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const before = await persistedSettings(worker)
      const refused = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toContain('Operator')
      expect(refused.error().message).toContain('Settings → Agent')
      expect(refused.error().message).toContain('Nothing was changed.')
      expect(await persistedSettings(worker)).toEqual(before)

      // The person raises the level; the very next call from the same agent goes through.
      const raised = await personCli(worker, ['settings', 'set', 'agentControlLevel', 'operator'])
      expect(raised.status, raised.stderr).toBe(0)
      const set = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
      expect(set.status, set.stderr).toBe(0)
      expect(set.json()).toMatchObject({ changed: true, key: 'terminalFontSize' })
      expect((await persistedSettings(worker)).terminalFontSize).toBe(15)

      const again = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
      expect(again.status, again.stderr).toBe(0)
      expect(again.json()).toMatchObject({ changed: false })
      expect((await persistedSettings(worker)).terminalFontSize).toBe(15)
    },
  )
})

test('"Turn on full access" works at Operator and is refused at Collaborator', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    expect((await persistedSettings(worker)).agentFullAccess).toBe(false)
    const set = await cli.run(['settings', 'set', 'agentFullAccess', 'true'])
    expect(set.status, set.stderr).toBe(0)
    expect(set.json()).toMatchObject({ changed: true, key: 'agentFullAccess' })
    expect((await persistedSettings(worker)).agentFullAccess).toBe(true)
  })
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const before = await persistedSettings(worker)
      const refused = await cli.run(['settings', 'set', 'agentFullAccess', 'true'])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toContain('Operator')
      expect(refused.error().message).toContain('Nothing was changed.')
      expect(await persistedSettings(worker)).toEqual(before)
    },
  )
})

test('"Install this plugin and turn it on" installs it enabled at Operator', async () => {
  const plugin = await createCommandPlugin('single')
  try {
    await withAgentRequest({}, async ({ worker, cli }) => {
      const state = async () =>
        JSON.parse((await personCli(worker, ['plugin', 'get', plugin.id])).stdout).plugin as {
          enabled: boolean
        }
      const installed = await cli.run(['plugin', 'install', plugin.directory])
      expect(installed.status, installed.stderr).toBe(0)
      expect(installed.json()).toMatchObject({ id: plugin.id, enabled: true, running: true })
      expect(installed.json()).not.toHaveProperty('waitingFor')
      expect(await state()).toMatchObject({ enabled: true })

      const disabled = await cli.run(['plugin', 'disable', plugin.id])
      expect(disabled.status, disabled.stderr).toBe(0)
      const enable = await cli.run(['plugin', 'enable', plugin.id])
      expect(enable.status, enable.stderr).toBe(0)
      expect(await state()).toMatchObject({ enabled: true })
    })
  } finally {
    await rm(plugin.directory, { recursive: true, force: true })
  }
})

test('a plain terminal asked to rename the project is refused and nothing changes', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  await withAgentRequest({}, async ({ worker }) => {
    const shell = await worker.createTerminal(projectId, 'terminal', MAIN)
    const before = (await persistedProject(worker)).name
    const output = await terminalCommand(
      worker,
      shell,
      shellCommand('project', 'rename', '--project', '@self', '--name', 'Lab 2'),
      'PLAIN_RENAME',
    )
    expect(output).toMatch(/\bexit=4\b/)
    expect(output).toContain('Nothing was changed.')
    expect((await persistedProject(worker)).name).toBe(before)
  })
})

test('"Type q into that terminal": a terminal the caller did not create is refused at Collaborator and typed into at Operator', async () => {
  test.skip(process.platform === 'win32', 'POSIX shell command lines')
  const send = (
    cli: { run: (args: string[]) => Promise<{ status: number | null }> },
    node: string,
  ) => cli.run(['terminal', 'send', '--node', node, '--text', 'echo TYPED_BY_AGENT', '--enter'])
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const theirs = await worker.createTerminal(projectId, 'terminal', MAIN)
      const refused = await cli.run([
        'terminal',
        'send',
        '--node',
        theirs.nodeId,
        '--text',
        'echo TYPED_BY_AGENT',
        '--enter',
      ])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toMatch(/Nothing was (changed|sent)\./)

      // The same text in a terminal the caller started reaches its shell: the read-back can see it.
      const mine = (await cli.run(['terminal', 'run', 'sh', '--title', 'Mine', '-q'])).stdout.trim()
      expect(mine).not.toBe('')
      expect((await send(cli, mine)).status).toBe(0)
      const sessionOf = async (nodeId: string) =>
        (await cli.run(['terminal', 'get', '--node', nodeId])).json().sessionId as string
      await expect
        .poll(async () => worker.snapshot(await sessionOf(mine)), { timeout: 15_000 })
        .toContain('TYPED_BY_AGENT')
      expect(await worker.snapshot(theirs.sessionId)).not.toContain('TYPED_BY_AGENT')
    },
  )
  await withAgentRequest({}, async ({ worker, cli }) => {
    const theirs = await worker.createTerminal(projectId, 'terminal', MAIN)
    expect((await send(cli, theirs.nodeId)).status).toBe(0)
    await expect
      .poll(async () => worker.snapshot(theirs.sessionId), { timeout: 15_000 })
      .toContain('TYPED_BY_AGENT')
  })
})
