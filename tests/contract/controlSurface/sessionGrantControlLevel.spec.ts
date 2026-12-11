// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  readGrantControl,
  resolveGrantControlLevel,
} from '../../../src/app/main/controlSurface/http/sessionGrantControlLevel'

const local = { delegated: undefined, nodeId: 'node-123' }
const agentNode = { nodeKind: 'agent', agentState: null } as const
const operatorSetting = { agentControlLevel: 'operator' }

describe('effective agent control level', () => {
  it.each([
    ['agent node', local, operatorSetting, agentNode, 'operator'],
    [
      'terminal with a live agent',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: 'working' },
      'operator',
    ],
    [
      'terminal with an idle agent',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: 'idle' },
      'operator',
    ],
    [
      'terminal whose agent exited',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: 'exited' },
      'collaborator',
    ],
    [
      'terminal with an unknown observation',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: 'unknown' },
      'collaborator',
    ],
    [
      'plain terminal',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: null },
      'collaborator',
    ],
    [
      'delegated grant',
      { delegated: true, nodeId: 'node-123' },
      operatorSetting,
      agentNode,
      'collaborator',
    ],
    ['standalone session', { nodeId: null }, operatorSetting, agentNode, 'collaborator'],
    [
      'node missing from the records',
      local,
      operatorSetting,
      { nodeKind: null, agentState: 'working' },
      'collaborator',
    ],
    [
      'collaborator setting',
      local,
      { agentControlLevel: 'collaborator' },
      agentNode,
      'collaborator',
    ],
    ['new install (nothing saved)', local, {}, agentNode, 'operator'],
    ['saved settings without the key', local, { language: 'en' }, agentNode, 'collaborator'],
    ['invalid setting', local, { agentControlLevel: 'root' }, agentNode, 'collaborator'],
    ['unreadable settings', local, 'corrupt', agentNode, 'collaborator'],
  ] as const)('%s → %s', (_name, grant, settings, facts, level) => {
    expect(resolveGrantControlLevel(grant, settings, facts).level).toBe(level)
  })

  it('reports the saved setting even when it does not reach the caller', () => {
    expect(
      resolveGrantControlLevel({ delegated: true, nodeId: 'n' }, operatorSetting, agentNode),
    ).toEqual({ level: 'collaborator', setting: 'operator' })
  })
})

describe('reading the level per request', () => {
  const grant = { projectId: 'project-1', nodeId: 'node-123', sessionId: 'session-1' }
  const state = (settings: unknown) => ({
    formatVersion: 1,
    activeWorkspaceId: 'project-1',
    workspaces: [
      {
        id: 'project-1',
        name: 'Review',
        path: '/tmp/review',
        nodes: [{ id: 'node-123', kind: 'agent', title: 'Lead', sessionId: 'session-1' }],
        spaces: [],
      },
    ],
    settings,
  })

  it('reads the current setting on every call, so turning it down applies immediately', async () => {
    let saved: unknown = operatorSetting
    const readers = { readAppState: async () => state(saved), readAgentState: () => null }
    expect((await readGrantControl(grant, readers)).level).toBe('operator')
    saved = { agentControlLevel: 'collaborator' }
    expect((await readGrantControl(grant, readers)).level).toBe('collaborator')
  })

  it('fails closed to collaborator on a read error', async () => {
    const control = await readGrantControl(grant, {
      readAppState: async () => {
        throw new Error('database is locked')
      },
      readAgentState: () => null,
    })
    expect(control).toEqual({ level: 'collaborator', setting: null })
  })

  it('fails closed when the runtime observation throws', async () => {
    const control = await readGrantControl(grant, {
      readAppState: async () => state(operatorSetting),
      readAgentState: () => {
        throw new Error('registry disposed')
      },
    })
    expect(control.level).toBe('collaborator')
  })

  it('does not find a node of another project', async () => {
    const control = await readGrantControl(
      { ...grant, projectId: 'project-2' },
      { readAppState: async () => state(operatorSetting), readAgentState: () => 'working' },
    )
    expect(control.level).toBe('collaborator')
  })
})
