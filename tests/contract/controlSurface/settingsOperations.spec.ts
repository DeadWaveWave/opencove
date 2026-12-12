// @vitest-environment node
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { registerSettingsHandlers } from '../../../src/app/main/controlSurface/handlers/settingsHandlers'
import { SESSION_GRANT_POLICY } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import { DEFAULT_AGENT_SETTINGS } from '../../../src/contexts/settings/domain/agentSettings'
import { settingsOperations } from '../../../src/shared/contracts/controlSurface/operations/domains/settings'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const CANARY = 'sk-contract-canary-41d2'
const person = createControlSurfaceHttpServerContext({
  enableWebShell: false,
  ptyProtocolVersion: 1,
  replayWindowMaxBytes: 10,
})
const { grant } = new SessionGrantRegistry(() => true).issue({
  projectId: 'project-123',
  spaceId: 'space-123',
  nodeId: 'node-123',
  sessionId: 'session-123',
})
const agent: ControlSurfaceContext = {
  ...person,
  requestAuth: { kind: 'session-grant', grant },
}

async function fixture() {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState('/workspace/review', 'project-123', 'space-123')
  await store.writeAppState({
    ...state,
    settings: {
      ...DEFAULT_AGENT_SETTINGS,
      agentEnvByProvider: {
        ...DEFAULT_AGENT_SETTINGS.agentEnvByProvider,
        codex: [{ id: 'row-1', key: 'OPENAI_API_KEY', value: CANARY, enabled: true }],
      },
    },
  })
  const control = createControlSurface()
  registerSettingsHandlers(control, async () => store)
  const envelope = (ctx: ControlSurfaceContext, id: string, payload: unknown) =>
    control.invoke(ctx, {
      kind: id.endsWith('.list') || id.endsWith('.get') ? 'query' : 'command',
      id,
      payload,
    }) as Promise<{ ok: boolean; value?: unknown; error?: unknown }>
  const call = async (ctx: ControlSurfaceContext, id: string, payload: unknown) => {
    const result = await envelope(ctx, id, payload)
    if (!result.ok) {
      throw result.error
    }
    return result.value
  }
  return { store, call, envelope }
}

describe('settings operations', () => {
  it('export strict, representable input schemas', () => {
    for (const operation of settingsOperations) {
      expect(getControlSurfaceOperation(operation.id)).toBe(operation)
      expect(() =>
        z.toJSONSchema(operation.input, { io: 'input', unrepresentable: 'throw' }),
      ).not.toThrow()
    }
    const set = getControlSurfaceOperation('settings.set')!
    expect(
      set.contract === 'schema' && set.input.safeParse({ key: 'a', value: 1, x: 1 }).success,
    ).toBe(false)
    expect(
      set.contract === 'schema' &&
        set.input.safeParse({ changes: Array.from({ length: 21 }, () => ({ key: 'a', value: 1 })) })
          .success,
    ).toBe(false)
  })

  it('declares read and configure classes in the grant policy', () => {
    expect(SESSION_GRANT_POLICY['settings.list']).toEqual({ access: 'allow' })
    expect(SESSION_GRANT_POLICY['settings.get']).toEqual({ access: 'allow' })
    expect(SESSION_GRANT_POLICY['settings.set'].access).toBe('deny')
    expect(SESSION_GRANT_POLICY['settings.reset'].access).toBe('deny')
  })

  it('lists, gets, sets and resets for a person', async () => {
    const { store, call } = await fixture()
    const list = (await call(person, 'settings.list', { search: 'font' })) as {
      settings: { key: string }[]
    }
    expect(list.settings.map(row => row.key)).toEqual(
      expect.arrayContaining(['uiFontSize', 'terminalFontSize', 'terminalFontFamily']),
    )
    expect(await call(person, 'settings.list', null)).toMatchObject({ total: 79 })
    expect(await call(person, 'settings.get', { key: 'uiFontSize' })).toMatchObject({ value: 18 })
    const before = await store.readAppStateRevision()
    const set = await call(person, 'settings.set', { key: 'uiFontSize', value: 20 })
    expect(set).toMatchObject({
      changed: true,
      key: 'uiFontSize',
      value: 20,
      previous: 18,
      effect: 'live',
      revision: before + 1,
      warnings: [],
    })
    expect(await call(person, 'settings.reset', { key: 'uiFontSize' })).toMatchObject({
      changed: true,
      value: 18,
      previous: 20,
    })
    const batch = await call(person, 'settings.set', {
      changes: [
        { key: 'language', value: 'zh-CN' },
        { key: 'uiTheme', value: 'light' },
      ],
    })
    expect(batch).toMatchObject({
      changed: true,
      results: [{ key: 'language' }, { key: 'uiTheme' }],
    })
  })

  it('refuses invalid input with common.invalid_input and changes nothing', async () => {
    const { store, call } = await fixture()
    const revision = await store.readAppStateRevision()
    for (const payload of [
      { key: 'uiFontSize', value: 99 },
      { key: 'uiFontSize' },
      { key: 'noSuchSetting', value: 1 },
    ]) {
      await expect(call(person, 'settings.set', payload)).rejects.toMatchObject({
        code: 'common.invalid_input',
      })
    }
    await expect(call(person, 'settings.list', { section: 'nowhere' })).rejects.toMatchObject({
      code: 'common.invalid_input',
    })
    expect(await store.readAppStateRevision()).toBe(revision)
  })

  it('redacts secrets for a session grant and keeps writes behind the policy', async () => {
    const { call, envelope } = await fixture()
    const outputs = [
      await call(agent, 'settings.list', null),
      await call(agent, 'settings.get', { key: 'agentEnvByProvider' }),
      await call(agent, 'settings.get', { key: 'agentEnvByProvider.codex' }),
    ]
    for (const output of outputs) {
      expect(JSON.stringify(output)).not.toContain(CANARY)
    }
    expect(outputs[1]).toMatchObject({ value: { set: true }, access: 'read' })
    const denied = await envelope(agent, 'settings.set', { key: 'uiFontSize', value: 20 })
    expect(denied).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
    expect(JSON.stringify(denied)).not.toContain(CANARY)
    expect(
      JSON.stringify(await call(person, 'settings.get', { key: 'agentEnvByProvider' })),
    ).toContain(CANARY)
  })

  const leveledContext = (level: 'collaborator' | 'operator'): ControlSurfaceContext => ({
    ...person,
    requestAuth: { kind: 'session-grant', grant, control: { level, setting: level } },
  })

  it('refuses a collaborator grant changing the control level or the Full Access default', async () => {
    const { store, envelope } = await fixture()
    const revision = await store.readAppStateRevision()
    const attempts: [string, unknown][] = [
      ['settings.set', { key: 'agentControlLevel', value: 'operator' }],
      ['settings.set', { key: 'agentFullAccess', value: true }],
      ['settings.reset', { key: 'agentControlLevel' }],
      ['settings.reset', { key: 'agentFullAccess' }],
    ]
    for (const [id, payload] of attempts) {
      expect(
        await envelope(leveledContext('collaborator'), id, payload),
        `${id} ${JSON.stringify(payload)}`,
      ).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
    }
    expect(await store.readAppStateRevision()).toBe(revision)
  })

  it('lets an operator grant change the control level and the Full Access default', async () => {
    const { store, call } = await fixture()
    const operator = leveledContext('operator')
    expect(
      await call(operator, 'settings.set', { key: 'agentControlLevel', value: 'collaborator' }),
    ).toMatchObject({ changed: true, key: 'agentControlLevel', value: 'collaborator' })
    expect(
      await call(operator, 'settings.set', { key: 'agentFullAccess', value: true }),
    ).toMatchObject({ changed: true, key: 'agentFullAccess', value: true })
    expect(await call(operator, 'settings.reset', { key: 'agentFullAccess' })).toMatchObject({
      key: 'agentFullAccess',
    })
    const saved = (await store.readAppState()) as { settings: Record<string, unknown> }
    expect(saved.settings.agentControlLevel).toBe('collaborator')
  })
})
