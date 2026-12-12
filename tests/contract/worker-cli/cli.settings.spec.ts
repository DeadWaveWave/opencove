import { expect, test } from '@playwright/test'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { persistedSettings, withAgentRequest } from './agent-requests.helpers'
import { withWorker, type WorkerFixture } from './fixture'
import { jsonOutput, terminalCommand } from './terminal'

const projectId = 'settings-project'
const CANARY = 'sk-worker-cli-canary-93b1'

function personCli(worker: WorkerFixture, ...args: string[]) {
  const env = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('OPENCOVE_')) {
      delete env[key]
    }
  }
  const result = spawnSync(
    process.execPath,
    [resolve('out/cli/opencove.mjs'), '--user-data', worker.profile, 'settings', ...args],
    { env, encoding: 'utf8', timeout: 30_000 },
  )
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

/** Collect sync events the way an open OpenCove window receives them. */
async function watchEvents(worker: WorkerFixture) {
  const controller = new AbortController()
  const response = await fetch(`http://127.0.0.1:${worker.port()}/events`, {
    headers: { authorization: `Bearer ${worker.token}`, accept: 'text/event-stream' },
    signal: controller.signal,
  })
  expect(response.ok).toBe(true)
  let text = ''
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  void (async () => {
    try {
      for (;;) {
        // eslint-disable-next-line no-await-in-loop -- SSE frames arrive in order.
        const chunk = await reader.read()
        if (chunk.done) {
          return
        }
        text += decoder.decode(chunk.value, { stream: true })
      }
    } catch {
      // Aborted when the test ends.
    }
  })()
  return { text: () => text, close: () => controller.abort() }
}

test('settings commands read and change settings on a real Worker', async () => {
  test.setTimeout(120_000)
  await withWorker(async worker => {
    // Saved before Full Access existed: the key is absent and resolves to the legacy value.
    await worker.seed(projectId, [], [], {
      language: 'en',
      agentEnvByProvider: {
        codex: [{ id: 'row-1', key: 'OPENAI_API_KEY', value: CANARY, enabled: true }],
      },
    })
    const events = await watchEvents(worker)
    try {
      const table = personCli(worker, 'list', '--search', 'font', '-o', 'table')
      expect(table.status, table.stderr).toBe(0)
      expect(table.stdout).toMatch(/uiFontSize\s+18\s+write\s+Interface Font Size/)

      const set = personCli(worker, 'set', 'uiFontSize', '20')
      expect(set.status, set.stderr).toBe(0)
      const result = JSON.parse(set.stdout)
      expect(result).toMatchObject({
        changed: true,
        key: 'uiFontSize',
        value: 20,
        previous: 18,
        effect: 'live',
        warnings: [],
      })
      // An open window refreshes on app_state.updated for the committed revision.
      await expect
        .poll(() => events.text(), { timeout: 10_000 })
        .toContain(`"type":"app_state.updated","revision":${result.revision}`)

      const state = await worker.invoke<{ state: { settings: Record<string, unknown> } }>(
        'sync.state',
        null,
        'query',
      )
      expect(state.state.settings).toMatchObject({ uiFontSize: 20, agentFullAccess: true })

      const typo = personCli(worker, 'set', 'uiFontSise', '20')
      expect(typo.status).toBe(2)
      const typoError = JSON.parse(typo.stderr).error
      expect(typoError.message).toContain('Did you mean: uiFontSize')
      // Commands live in next, never in hint; candidates are printed once, at the top level.
      expect(typoError.hint).toBeUndefined()
      expect(typoError.next).toContain('opencove settings list font')
      expect(typoError.candidates).toContain('uiFontSize')
      expect(typoError.details?.candidates).toBeUndefined()

      // The same key written another way gets the caller's write back with the real key; a
      // text that only resembles keys gets reads, never a write to one of them.
      const dotted = personCli(worker, 'set', 'terminal.fontSize', '16')
      expect(dotted.status).toBe(2)
      // The corrected command is the caller's own words (here with --user-data) and the real key.
      const dottedNext: string[] = JSON.parse(dotted.stderr).error.next
      expect(dottedNext[0]).toMatch(/^opencove --user-data \S+ settings set terminalFontSize 16$/)
      expect(dottedNext.slice(1)).toEqual([
        'opencove settings get terminalFontSize',
        'opencove settings list terminal',
      ])
      const vague = personCli(worker, 'set', 'fontSize', '16')
      expect(vague.status).toBe(2)
      const vagueNext: string[] = JSON.parse(vague.stderr).error.next
      expect(vagueNext.length).toBeGreaterThan(0)
      expect(vagueNext.filter(line => !/^opencove settings (get|list) /.test(line))).toEqual([])

      const range = personCli(worker, 'set', 'uiFontSize', '99')
      expect(range.status).toBe(2)
      expect(JSON.parse(range.stderr).error.message).toBe(
        'Invalid value for uiFontSize: 99. Allowed: a number from 14 to 24 in steps of 1. OpenCove would store 24 instead. Nothing was changed.',
      )

      const json = personCli(worker, 'set', 'taskTagOptions', '--json', '["feature","bug"]')
      expect(JSON.parse(json.stdout)).toMatchObject({ value: ['feature', 'bug'] })
      const reset = personCli(worker, 'reset', 'uiFontSize')
      expect(JSON.parse(reset.stdout)).toMatchObject({ changed: true, value: 18, previous: 20 })

      const shell = await worker.createTerminal(projectId)
      const secret = await terminalCommand(
        worker,
        shell,
        'opencove settings get agentEnvByProvider',
        'SETTINGS_SECRET',
      )
      expect(secret).not.toContain(CANARY)
      expect(jsonOutput(secret)).toMatchObject({ value: { set: true }, access: 'person' })
      const denied = await terminalCommand(
        worker,
        shell,
        'opencove settings set uiFontSize 21',
        'SETTINGS_DENIED',
      )
      expect(denied).toMatch(/\bexit=4\b/)
      expect(personCli(worker, 'get', 'uiFontSize').stdout).toContain('"value":18')
    } finally {
      events.close()
    }
  })
})

test('an operator agent makes the terminal font bigger in two commands', async () => {
  test.setTimeout(120_000)
  await withAgentRequest({}, async ({ worker, cli }) => {
    const before = await persistedSettings(worker)
    const found = await cli.run(['settings', 'list', 'terminal', 'font'])
    expect(found.status, found.stderr).toBe(0)
    const list = found.json() as { settings: Record<string, unknown>[]; notice?: string }
    expect(list.notice).toBeUndefined()
    expect(list.settings[0]).toEqual({
      key: 'terminalFontSize',
      title: 'Terminal Font Size',
      section: 'terminal',
      value: before.terminalFontSize,
      access: 'write',
    })
    const set = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
    expect(set.status, set.stderr).toBe(0)
    expect(set.json()).toMatchObject({ changed: true, key: 'terminalFontSize', effect: 'live' })
    expect(await persistedSettings(worker)).toEqual({ ...before, terminalFontSize: 15 })
  })
})

test('a collaborator agent reads a notice and its set is refused with nothing changed', async () => {
  test.setTimeout(120_000)
  await withAgentRequest(
    { settings: { agentControlLevel: 'collaborator' } },
    async ({ worker, cli }) => {
      const before = await persistedSettings(worker)
      const found = await cli.run(['settings', 'list', 'terminal', 'font'])
      expect(found.status, found.stderr).toBe(0)
      const list = found.json() as { settings: Record<string, unknown>[]; notice?: string }
      expect(list.notice).toBe(
        'Agent control is collaborator: settings are read-only for agents. A person can switch it in Settings → Agent → Permissions → Agent control.',
      )
      expect(list.settings[0]).toMatchObject({ key: 'terminalFontSize', access: 'read' })
      const refused = await cli.run(['settings', 'set', 'terminalFontSize', '15'])
      expect(refused.status).toBe(4)
      // The read is still allowed, so the agent can report the current value.
      expect(refused.stderr).toContain('opencove settings get terminalFontSize')
      expect(await persistedSettings(worker)).toEqual(before)
    },
  )
})
