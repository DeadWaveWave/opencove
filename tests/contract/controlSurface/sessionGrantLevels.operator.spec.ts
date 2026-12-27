// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  sessionGrantAccess,
  sessionGrantAllowsOperation,
  sessionGrantDeniedError,
} from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'
import {
  OPERATION_CLASSES,
  operationClass,
  servedToAppOnly,
} from '../../../src/app/main/controlSurface/http/operationClasses'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'

const operator = { level: 'operator', setting: 'operator' } as const
const collaborator = { level: 'collaborator', setting: 'collaborator', hostsAgent: true } as const
/** The same callers while the person lets Operator agents manage the Worker (the default). */
const operatorWithWorker = { ...operator, workerAccess: true } as const
const collaboratorWithWorker = { ...collaborator, workerAccess: true } as const
const ids = CONTROL_SURFACE_OPERATIONS.map(op => op.id)

it('classifies every registered operation and nothing else', () => {
  expect(Object.keys(OPERATION_CLASSES).sort()).toEqual([...ids].sort())
  expect(operationClass('unknown.operation')).toBe('internal')
})

it.each([
  ['project.add', 'human'],
  ['workspace.approveRoot', 'human'],
  ['mount.create', 'human'],
  ['mount.promote', 'human'],
  ['mount.remove', 'human'],
  ['endpoint.register', 'human'],
  ['worker.config.set', 'human'],
  ['worker.shutdown', 'human'],
  ['auth.issueWebSessionTicket', 'human'],
  ['session.writeNode', 'human'],
  ['sync.writeState', 'internal'],
  ['sync.state', 'internal'],
  ['sync.readWorkspaceStateRaw', 'internal'],
  ['worker.maintenance.acquire', 'internal'],
  ['pty.debugCrashHost', 'internal'],
  ['plugin.install', 'configure'],
  ['plugin.git.install', 'configure'],
  ['plugin.uninstall', 'configure'],
  ['plugin.git.check', 'configure'],
  ['plugin.discover', 'configure'],
  ['plugin.repository.details', 'configure'],
  ['plugin.preferences.set', 'configure'],
  ['plugin.storage.set', 'configure'],
  ['plugin.command.run', 'configure'],
  ['plugin.window.open', 'configure'],
  ['plugin.setEnabled', 'configure'],
  ['plugin.git.apply', 'configure'],
  ['plugin.git.update', 'configure'],
  ['plugin.reload', 'configure'],
  ['plugin.rollback', 'configure'],
  ['agent.prompt', 'coordinate'],
  ['node.create', 'canvas'],
  ['session.launchAgent', 'runtime'],
  ['node.list', 'read'],
] as const)('classifies %s as %s', (id, expected) => {
  expect(OPERATION_CLASSES[id]).toBe(expected)
})

it('keeps queries out of the mutation classes', () => {
  for (const op of CONTROL_SURFACE_OPERATIONS) {
    const cls = OPERATION_CLASSES[op.id]
    if (cls === 'read') {
      expect(op.kind, op.id).toBe('query')
    }
    if (cls === 'canvas' || cls === 'runtime' || cls === 'coordinate') {
      expect(op.kind, op.id).toBe('command')
    }
  }
})

describe('operator level', () => {
  it.each(ids)('%s follows its class', id => {
    const cls = OPERATION_CLASSES[id]
    const local = sessionGrantAccess(id, { tier: 'interact' }, operator)
    const before = sessionGrantAccess(id, { tier: 'interact' }, collaborator)
    if (cls === 'internal' || servedToAppOnly(id)) {
      expect(before.access).toBe('denied')
      expect(local.access).toBe('denied')
    } else if (cls === 'configure' || cls === 'human') {
      expect(before.access).toBe('denied')
      expect(local.access).not.toBe('denied')
    } else {
      expect(local).toEqual(before)
    }
    // The read tier stays a ceiling at every level.
    if (CONTROL_SURFACE_OPERATIONS.find(op => op.id === id)!.scope !== 'read') {
      expect(sessionGrantAccess(id, { tier: 'read' }, operator).access).toBe('denied')
    }
  })

  it('refuses configure at collaborator with the Settings place and no other credential', () => {
    const error = sessionGrantDeniedError('plugin.uninstall', { tier: 'interact' }, collaborator)
    expect(error).toMatchObject({
      code: 'common.forbidden',
      details: {
        reason: 'operation_denied',
        operationId: 'plugin.uninstall',
        operationClass: 'configure',
        requires: 'operator_level',
        message:
          'plugin.uninstall is not available to agent terminals: it needs the Operator agent control level; a person can turn it on in Settings → Agent → Permissions → Agent control. Nothing was changed.',
      },
    })
    expect(JSON.stringify(error)).not.toMatch(/token|bearer|credential/i)
  })

  it.each([
    [
      'a plain terminal',
      { level: 'collaborator', setting: 'collaborator', hostsAgent: false },
      /^settings\.set is not available to OpenCove terminals: .*applies only to a terminal running an agent; a plain terminal stays at Collaborator/,
    ],
    [
      'a caller whose facts are unknown',
      { level: 'collaborator', setting: 'collaborator' },
      /^settings\.set is not available to agent terminals: .*applies only to an agent running on a canvas this Worker owns/,
    ],
  ] as const)('does not tell %s to turn Operator on', (_name, control, wording) => {
    const message = String(
      (
        sessionGrantDeniedError('settings.set', { tier: 'interact' }, control).details as {
          message: string
        }
      ).message,
    )
    expect(message).toMatch(wording)
    expect(message).toContain('a person can do this in OpenCove')
    expect(message).not.toContain('a person can turn it on')
    expect(message).toMatch(/Nothing was changed\.$/)
  })

  it('explains an Operator setting that does not reach this session', () => {
    const scoped = { level: 'collaborator', setting: 'operator' } as const
    expect(sessionGrantAccess('plugin.uninstall', { tier: 'interact' }, scoped).reason).toMatch(
      /applies only to an agent running on a canvas this Worker owns/,
    )
  })

  const humanIds = ids.filter(id => OPERATION_CLASSES[id] === 'human' && !servedToAppOnly(id))
  const workerRuntimeIds = ids.filter(
    id => OPERATION_CLASSES[id] !== 'internal' && servedToAppOnly(id),
  )
  const internalIds = ids.filter(id => OPERATION_CLASSES[id] === 'internal')

  it('has human-class operations to cover', () => {
    expect(humanIds.length).toBeGreaterThan(0)
    expect(humanIds).toContain('mount.create')
    expect(humanIds).toContain('project.add')
  })

  it.each(humanIds)('allows the human operation %s at the operator level', id => {
    expect(sessionGrantAccess(id, { tier: 'interact' }, operator).access).toBe('allowed')
    expect(sessionGrantAllowsOperation(id, { tier: 'interact' }, operator)).toBe(true)
  })

  it.each(humanIds)(
    'refuses the human operation %s at collaborator as an operator-level need',
    id => {
      expect(sessionGrantDeniedError(id, { tier: 'interact' }, collaborator)).toMatchObject({
        details: {
          operationClass: 'human',
          requires: 'operator_level',
          message: `${id} is not available to agent terminals: it needs the Operator agent control level; a person can turn it on in Settings → Agent → Permissions → Agent control. Nothing was changed.`,
        },
      })
    },
  )

  it('lists the Worker runtime operations, which need the Worker setting as well as the level', () => {
    expect([...workerRuntimeIds].sort()).toEqual([
      'auth.issueWebSessionTicket',
      'worker.config.get',
      'worker.config.set',
      'worker.shutdown',
      'worker.webAccess.setSecurity',
      'worker.webAccess.setSettings',
    ])
    // Every `worker.` operation is either one of these or internal: the level alone opens none,
    // and the setting opens no internal one.
    for (const id of ids.filter(candidate => candidate.startsWith('worker.'))) {
      expect(sessionGrantAccess(id, { tier: 'interact' }, operator).access, id).toBe('denied')
      if (!workerRuntimeIds.includes(id)) {
        const withWorker = sessionGrantAccess(id, { tier: 'interact' }, operatorWithWorker)
        expect(withWorker.access, id).toBe('denied')
      }
    }
  })

  it.each(workerRuntimeIds)(
    'allows the Worker runtime operation %s at the operator level while the Worker setting is on',
    id => {
      expect(sessionGrantAccess(id, { tier: 'interact' }, operatorWithWorker).access).toBe(
        'allowed',
      )
      expect(sessionGrantAllowsOperation(id, { tier: 'interact' }, operatorWithWorker)).toBe(true)
    },
  )

  it.each(workerRuntimeIds)(
    'refuses the Worker runtime operation %s while the Worker setting is off and names the setting',
    id => {
      const worker =
        "the Worker's own runtime (its configuration, shutdown, Browser Access and web session tickets)"
      for (const [control, reason] of [
        [
          operator,
          `${worker} is turned off for agents; only a person turns it on, in Settings → Agent → Permissions → Agents manage the Worker`,
        ],
        [
          collaborator,
          `${worker} is turned off for agents and also needs the Operator agent control level; a person changes both in Settings → Agent → Permissions`,
        ],
      ] as const) {
        const error = sessionGrantDeniedError(id, { tier: 'interact' }, control)
        expect(sessionGrantAllowsOperation(id, { tier: 'interact' }, control)).toBe(false)
        expect(error).toMatchObject({
          code: 'common.forbidden',
          details: {
            reason: 'operation_denied',
            operationId: id,
            requires: 'person',
            message: `${id} is not available to agent terminals: ${reason}. Nothing was changed.`,
          },
        })
        // No other way in is named.
        expect(JSON.stringify(error)).not.toMatch(/token|bearer|credential/i)
      }
    },
  )

  it.each(workerRuntimeIds)(
    'refuses the Worker runtime operation %s at collaborator as an operator-level need while the setting is on',
    id => {
      expect(
        sessionGrantDeniedError(id, { tier: 'interact' }, collaboratorWithWorker),
      ).toMatchObject({
        details: {
          requires: 'operator_level',
          message: `${id} is not available to agent terminals: it needs the Operator agent control level; a person can turn it on in Settings → Agent → Permissions → Agent control. Nothing was changed.`,
        },
      })
    },
  )

  it.each(internalIds)('refuses the internal operation %s at the operator level', id => {
    const error = sessionGrantDeniedError(id, { tier: 'interact' }, operator)
    expect(sessionGrantAccess(id, { tier: 'interact' }, operator).access).toBe('denied')
    expect(error).toMatchObject({ details: { operationClass: 'internal', requires: 'opencove' } })
  })

  it('reaches an admin-scope human operation only at the operator level', () => {
    const admin = CONTROL_SURFACE_OPERATIONS.filter(
      op => op.scope === 'admin' && OPERATION_CLASSES[op.id] === 'human' && !servedToAppOnly(op.id),
    )
    expect(admin.length).toBeGreaterThan(0)
    for (const op of admin) {
      expect(sessionGrantAccess(op.id, { tier: 'interact' }, operator).access).toBe('allowed')
      expect(sessionGrantAccess(op.id, { tier: 'interact' }, collaborator).access).toBe('denied')
    }
  })

  it('admits a configure operation before validation only at the operator level', async () => {
    const surface = createControlSurface()
    const handle = vi.fn(() => ({ ok: true }))
    surface.register('plugin.storage.set', {
      kind: 'command',
      validate: x => x,
      handle,
      defaultErrorCode: 'common.unexpected',
    })
    const { grant } = new SessionGrantRegistry(() => true).issue({
      projectId: 'p',
      spaceId: 's',
      nodeId: 'n',
      sessionId: 'session',
    })
    const base = createControlSurfaceHttpServerContext({
      enableWebShell: false,
      ptyProtocolVersion: 1,
      replayWindowMaxBytes: 10,
    })
    const request = { id: 'plugin.storage.set', kind: 'command' as const, payload: {} }
    const denied = await surface.invoke(
      { ...base, requestAuth: { kind: 'session-grant', grant } },
      request,
    )
    expect(denied).toMatchObject({ ok: false, error: { code: 'common.forbidden' } })
    expect(handle).not.toHaveBeenCalled()
    const allowed = await surface.invoke(
      { ...base, requestAuth: { kind: 'session-grant', grant, control: operator } },
      request,
    )
    expect(allowed).toMatchObject({ ok: true })
    expect(handle).toHaveBeenCalledOnce()
  })
})
