// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { OPERATION_CLASSES } from '../../../src/app/main/controlSurface/http/operationClasses'
import { normalizeAgentControlLevel } from '../../../src/contexts/settings/domain/agentControlLevel'
import {
  grantControlMatters,
  isPersonShell,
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
    // An agent's run starts in `unknown` and returns there when observation degrades: still an
    // agent (the one meaning terminal.send uses too).
    [
      'terminal with an unknown observation',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: 'unknown' },
      'operator',
    ],
    [
      'terminal with an activity entry and no run state',
      local,
      operatorSetting,
      { nodeKind: 'terminal', agentState: null, agentActivity: true },
      'operator',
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
    ['saved settings without the key', local, { language: 'en' }, agentNode, 'operator'],
    ['invalid setting', local, { agentControlLevel: 'root' }, agentNode, 'collaborator'],
    ['unreadable settings', local, 'corrupt', agentNode, 'collaborator'],
  ] as const)('%s → %s', (_name, grant, settings, facts, level) => {
    expect(resolveGrantControlLevel(grant, settings, facts).level).toBe(level)
  })

  it('reports the saved setting even when it does not reach the caller', () => {
    expect(
      resolveGrantControlLevel({ delegated: true, nodeId: 'n' }, operatorSetting, agentNode),
    ).toEqual({
      level: 'collaborator',
      setting: 'operator',
      workerAccess: true,
      hostsAgent: true,
      personShell: false,
    })
  })

  // The person's choice to let Operator agents manage the Worker itself.
  it.each([
    ['new install (nothing saved)', {}, true],
    ['saved settings without the key', { language: 'en' }, true],
    ['turned on', { agentWorkerAccess: true }, true],
    ['turned off', { agentWorkerAccess: false }, false],
    ['invalid value', { agentWorkerAccess: 'yes' }, false],
    ['unreadable settings', 'corrupt', false],
  ] as const)('Worker setting: %s → %s', (_name, settings, workerAccess) => {
    expect(resolveGrantControlLevel(local, settings, agentNode).workerAccess).toBe(workerAccess)
  })
})

describe("the person's shell (exempt from the creation-tree rule below the Operator level)", () => {
  const plain = { nodeKind: 'terminal', agentState: null, agentActivity: false } as const
  it.each([
    ['root plain terminal', local, { ...plain, lineageRoot: true }, true],
    [
      'root terminal whose activity list was not read',
      local,
      { nodeKind: 'terminal', agentState: null, lineageRoot: true },
      false,
    ],
    [
      'root terminal with an activity entry',
      local,
      { ...plain, agentActivity: true, lineageRoot: true },
      false,
    ],
    [
      'root terminal whose agent run state is unknown',
      local,
      { ...plain, agentState: 'unknown', lineageRoot: true },
      false,
    ],
    [
      'root terminal with a waiting agent',
      local,
      { ...plain, agentState: 'waiting', lineageRoot: true },
      false,
    ],
    ['terminal another session started', local, { ...plain, lineageRoot: false }, false],
    ['creation records not read', local, plain, false],
    [
      'root terminal with a live agent',
      local,
      { ...plain, agentState: 'working', lineageRoot: true },
      false,
    ],
    [
      'root terminal whose agent exited',
      local,
      { ...plain, agentState: 'exited', lineageRoot: true },
      true,
    ],
    ['root agent window', local, { ...agentNode, lineageRoot: true }, false],
    ['delegated grant', { delegated: true, nodeId: 'n' }, { ...plain, lineageRoot: true }, false],
    ['standalone session', { nodeId: null }, { ...plain, lineageRoot: true }, false],
  ] as const)('%s → %s', (_name, grant, facts, expected) => {
    expect(isPersonShell(grant, facts)).toBe(expected)
    expect(resolveGrantControlLevel(grant, operatorSetting, facts).personShell).toBe(expected)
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
    expect(control).toEqual({ level: 'collaborator', setting: null, hostsAgent: false })
  })

  describe('reads the creation records only for a plain terminal, failing closed', () => {
    const terminalState = () => {
      const saved = state({ agentControlLevel: 'collaborator' })
      saved.workspaces[0].nodes[0].kind = 'terminal'
      return saved
    }
    const read = (readLineageRoot?: (nodeId: string) => Promise<boolean>) =>
      readGrantControl(grant, {
        readAppState: async () => terminalState(),
        readAgentState: () => null,
        readAgentActivity: () => false,
        ...(readLineageRoot ? { readLineageRoot } : {}),
      })

    it('a root is the person shell', async () => {
      const lookups: string[] = []
      const control = await read(async nodeId => {
        lookups.push(nodeId)
        return true
      })
      expect(control).toMatchObject({ level: 'collaborator', personShell: true, hostsAgent: false })
      expect(lookups).toEqual(['node-123'])
    })

    it('a terminal with a creation record is not', async () => {
      expect((await read(async () => false)).personShell).toBe(false)
    })

    it('an unavailable lineage store is not', async () => {
      const control = await read(async () => {
        throw new Error('persistence.unavailable')
      })
      expect(control).toMatchObject({ level: 'collaborator', personShell: false })
    })

    it('a Worker without a lineage reader is not', async () => {
      expect((await read()).personShell).toBe(false)
    })

    it('a terminal whose agent activity was not read is not', async () => {
      const control = await readGrantControl(grant, {
        readAppState: async () => terminalState(),
        readAgentState: () => null,
        readLineageRoot: async () => true,
      })
      expect(control).toMatchObject({ personShell: false, hostsAgent: false })
    })

    it.each([
      ['unknown', null, false],
      ['working', null, false],
      ['exited', null, true],
      ['absent', null, true],
      ['absent', 'activity entry', false],
    ] as const)(
      'agent run state %s (%s) → person shell %s',
      async (runState, activity, expected) => {
        const control = await readGrantControl(grant, {
          readAppState: async () => terminalState(),
          readAgentState: () => (runState === 'absent' ? null : runState),
          readAgentActivity: () => activity !== null,
          readLineageRoot: async () => true,
        })
        expect(control.personShell).toBe(expected)
        expect(control.hostsAgent).toBe(!expected)
      },
    )

    it('an agent window never reads them', async () => {
      let called = false
      await readGrantControl(grant, {
        readAppState: async () => state(operatorSetting),
        readAgentState: () => null,
        readLineageRoot: async () => {
          called = true
          return true
        },
      })
      expect(called).toBe(false)
    })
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

describe('default level and level-aware operations', () => {
  it.each([
    [{}, 'operator'],
    [{ language: 'en' }, 'operator'],
    [{ agentControlLevel: 'collaborator' }, 'collaborator'],
    [{ agentControlLevel: 'operator' }, 'operator'],
    [{ agentControlLevel: 'root' }, 'collaborator'],
    [{ agentControlLevel: null }, 'collaborator'],
  ] as const)('normalizes %j to %s', (settings, level) => {
    expect(normalizeAgentControlLevel(settings)).toBe(level)
  })

  it('reads the level for every configure and human operation', () => {
    const leveled = CONTROL_SURFACE_OPERATIONS.map(op => op.id).filter(id =>
      ['configure', 'human'].includes(OPERATION_CLASSES[id]),
    )
    expect(leveled.length).toBeGreaterThan(0)
    expect(leveled.filter(id => !grantControlMatters(id))).toEqual([])
  })
})
