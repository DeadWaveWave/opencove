import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { cli as shellCommand } from '../../support/cliSessionGrant'
import {
  MAIN,
  persistedSettings,
  personCli,
  projectId,
  withAgentRequest,
} from './agent-requests.helpers'
import { terminalCommand } from './terminal'

test.setTimeout(120_000)

test('"Switch the interface language and make the terminal font bigger" takes three commands', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const before = await persistedSettings(worker)
    const list = await cli.run(['settings', 'list', '--search', 'font'])
    expect(list.status, list.stderr).toBe(0)
    const row = (list.json().settings as { key: string; value: number }[]).find(
      setting => setting.key === 'terminalFontSize',
    )!
    const bigger = row.value + 2

    const language = await cli.run(['settings', 'set', 'language', 'zh-CN'])
    expect(language.status, language.stderr).toBe(0)
    const font = await cli.run(['settings', 'set', 'terminalFontSize', String(bigger)])
    expect(font.status, font.stderr).toBe(0)

    const after = await persistedSettings(worker)
    expect(after).toEqual({ ...before, language: 'zh-CN', terminalFontSize: bigger })
  })
})

test('"Turn on full access for all agents by default" works at Operator and is refused for a collaborator', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const before = await persistedSettings(worker)
    const set = await cli.run(['settings', 'set', 'agentFullAccess', 'true'])
    expect(set.status, set.stderr).toBe(0)
    expect(set.json()).toMatchObject({ key: 'agentFullAccess', changed: true, value: true })
    expect(await persistedSettings(worker)).toEqual({ ...before, agentFullAccess: true })
  })
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const before = await persistedSettings(worker)
      const refused = await cli.run(['settings', 'set', 'agentFullAccess', 'true'])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toContain('Settings → Agent')
      expect(refused.error().message).toContain('Nothing was changed.')
      expect(await persistedSettings(worker)).toEqual(before)
    },
  )
})

test('"Add this folder as a project" works at Operator and is refused for a collaborator', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const directory = join(worker.root, 'docs-project')
    await mkdir(directory)
    const added = await cli.run(['project', 'add', '--path', directory, '--name', 'Docs'])
    expect(added.status, added.stderr).toBe(0)
    expect(added.json()).toMatchObject({ name: 'Docs', path: directory })
    const listed = await cli.run(['project', 'list'])
    expect(JSON.stringify(listed.json())).toContain('"Docs"')
  })
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const directory = join(worker.root, 'docs-project')
      await mkdir(directory)
      const refused = await cli.run(['project', 'add', '--path', directory, '--name', 'Docs'])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toContain('Operator')
      expect(refused.error().message).toContain('Nothing was changed.')
      const listed = await cli.run(['project', 'list'])
      expect(JSON.stringify(listed.json())).not.toContain('"Docs"')
    },
  )
})

test('"Shut the Worker down" is refused at every level, in discovery and on the call', async () => {
  const refusedAt = (settings: Record<string, unknown>) =>
    withAgentRequest({ settings }, async ({ cli }) => {
      // Discovery says what the call will say: the Worker serves this to the app alone.
      const schema = await cli.run(['api', 'schema', 'worker.shutdown'])
      expect(schema.status, schema.stderr).toBe(0)
      expect(schema.json()).toMatchObject({
        access: 'denied',
        reason: expect.stringContaining('Settings → Worker'),
      })
      const refused = await cli.run(['api', 'call', 'worker.shutdown', '--input', '{}'])
      expect(refused.status).toBe(4)
      const message = String(refused.error().message)
      expect(message).toContain('stays outside every agent control level')
      expect(message).toContain('Settings → Worker')
      expect(message).toContain('Nothing was changed.')
      // The Worker still answers.
      const alive = await cli.run(['ping'])
      expect(alive.status, alive.stderr).toBe(0)
    })
  await refusedAt({})
  await refusedAt({ agentControlLevel: 'collaborator' })
})

test('a collaborator agent cannot raise its own control level', async () => {
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const before = await persistedSettings(worker)
      const refused = await cli.run(['settings', 'set', 'agentControlLevel', 'operator'])
      expect(refused.status).toBe(4)
      expect(refused.error().message).toContain('Settings → Agent')
      expect(await persistedSettings(worker)).toEqual(before)
      expect(before.agentControlLevel).toBe('collaborator')
    },
  )
})

test('authority follows the node and the Control Level the person set, at once', async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    // A plain shell terminal stays at Collaborator whatever the setting says.
    const shell = await worker.createTerminal(projectId, 'terminal', MAIN)
    const plain = await terminalCommand(
      worker,
      shell,
      shellCommand('settings', 'set', 'language', 'zh-CN'),
      'PLAIN_SETTINGS',
    )
    expect(plain).toMatch(/\bexit=4\b/)
    expect((await persistedSettings(worker)).language).not.toBe('zh-CN')
    // The same request from the agent node succeeds at Operator.
    const allowed = await cli.run(['settings', 'set', 'language', 'zh-CN'])
    expect(allowed.status, allowed.stderr).toBe(0)
    expect((await persistedSettings(worker)).language).toBe('zh-CN')

    // The person lowers the level; the running agent is refused on its very next call.
    const lowered = await personCli(worker, [
      'settings',
      'set',
      'agentControlLevel',
      'collaborator',
    ])
    expect(lowered.status, lowered.stderr).toBe(0)
    const refused = await cli.run(['settings', 'set', 'language', 'en'])
    expect(refused.status).toBe(4)
    expect((await persistedSettings(worker)).language).toBe('zh-CN')
  })
})
