// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  sessionGrantAccess,
  sessionGrantDeniedError,
} from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'
import {
  OPERATION_CLASSES,
  operationClass,
} from '../../../src/app/main/controlSurface/http/operationClasses'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'

const operator = { level: 'operator', setting: 'operator' } as const
const collaborator = { level: 'collaborator', setting: 'collaborator', hostsAgent: true } as const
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
  // Starting new plugin code stays human-only through constraints judged on input and plugin
  // state (tests/contract/controlSurface/pluginGrantAuthority.spec.ts).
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
    if (cls === 'configure') {
      expect(before.access).toBe('denied')
      expect(local.access).not.toBe('denied')
    } else if (cls === 'human' || cls === 'internal') {
      expect(local.access).toBe('denied')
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
    ['a plain terminal', { level: 'collaborator', setting: 'collaborator', hostsAgent: false }],
    ['a caller whose facts are unknown', { level: 'collaborator', setting: 'collaborator' }],
  ] as const)('does not tell %s to turn Operator on', (_name, control) => {
    const message = String(
      (
        sessionGrantDeniedError('settings.set', { tier: 'interact' }, control).details as {
          message: string
        }
      ).message,
    )
    expect(message).toMatch(/applies only to an agent running on a canvas this Worker owns/)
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

  it.each([collaborator, operator])('refuses human operations with the GUI place', control => {
    expect(sessionGrantDeniedError('mount.create', { tier: 'interact' }, control)).toMatchObject({
      details: {
        requires: 'person',
        operationClass: 'human',
        message:
          'mount.create is not available to agent terminals: it requires a human decision: only a person can do this, in OpenCove under Settings → Worker → Remote Connections. Nothing was changed.',
      },
    })
    expect(sessionGrantDeniedError('project.add', { tier: 'interact' }, control)).toMatchObject({
      details: { message: expect.stringContaining('Add Project in the Sidebar') },
    })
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
