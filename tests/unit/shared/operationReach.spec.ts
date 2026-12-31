import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  OPERATION_REACH,
  operationReach,
} from '../../../src/shared/contracts/controlSurface/operationReach'

// Every change to this list is a reviewed decision about what a delegated session may do.
const HOST_OPERATIONS = [
  'activity.list',
  'agent.listSessions',
  'auth.issueWebSessionTicket',
  'endpoint.homeDirectory',
  'endpoint.list',
  'endpoint.overview.list',
  'endpoint.ping',
  'endpoint.prepare',
  'endpoint.readDirectory',
  'endpoint.register',
  'endpoint.registerManagedSsh',
  'endpoint.repair',
  'endpoint.sshConfigHosts',
  'endpoint.updateManagedSsh',
  'filesystem.canonicalPath',
  'filesystem.copyEntry',
  'filesystem.createDirectory',
  'filesystem.deleteEntry',
  'filesystem.moveEntry',
  'filesystem.mutationCapabilities',
  'filesystem.readDirectory',
  'filesystem.readFileBytes',
  'filesystem.readFileText',
  'filesystem.renameEntry',
  'filesystem.stat',
  'filesystem.writeFileText',
  'gitWorktree.create',
  'gitWorktree.getDefaultBranch',
  'gitWorktree.graph',
  'gitWorktree.listBranches',
  'gitWorktree.listWorktrees',
  'gitWorktree.remove',
  'gitWorktree.renameBranch',
  'gitWorktree.statusSummary',
  'gitWorktree.suggestNames',
  'integration.github.resolvePullRequests',
  'plugin.details',
  'plugin.discover',
  'plugin.git.check',
  'plugin.list',
  'plugin.preferences.get',
  'plugin.preferences.set',
  'plugin.repository.details',
  'plugin.skill.get',
  'plugin.source',
  'plugin.storage.get',
  'plugin.storage.set',
  'pty.listProfiles',
  'system.capabilities',
  'system.homeDirectory',
  'system.operation.describe',
  'system.operations',
  'system.ping',
  'system.whoami',
  'worker.config.get',
  'worker.config.set',
  'worker.maintenance.acquire',
  'worker.maintenance.activate',
  'worker.maintenance.release',
  'worker.maintenance.status',
  'worker.maintenance.stop',
  'worker.shutdown',
  'worker.webAccess.setSecurity',
  'worker.webAccess.setSettings',
]

// Independent oracle for the other side: these must never become host without a reviewed diff.
// session.* acts on canvas runtime by node address (R14); the plugin mutators close plugin windows;
// endpoint.remove deletes mount bindings that projects use.
const CANVAS_SAMPLE = [
  'agent.get',
  'agent.history.clear',
  'agent.list',
  'agent.prompt',
  'canvas.focus',
  'endpoint.remove',
  'mount.list',
  'node.create',
  'node.delete',
  'node.get',
  'node.list',
  'note.create',
  'plugin.install',
  'plugin.reload',
  'plugin.rollback',
  'plugin.setEnabled',
  'plugin.uninstall',
  'plugin.window.list',
  'project.list',
  'pty.debugCrashHost',
  'pty.spawn',
  'session.cleanupUnreferenced',
  'session.get',
  'session.kill',
  'session.list',
  'session.snapshot',
  'session.stopNode',
  'space.list',
  'task.claim',
] as const

describe('operation reach', () => {
  it.each(CANVAS_SAMPLE)('declares %s as canvas', id => {
    expect(OPERATION_REACH[id]).toBe('canvas')
    expect(operationReach(id)).toBe('canvas')
  })

  it('declares a reach for every control surface operation and nothing else', () => {
    expect(Object.keys(OPERATION_REACH).sort()).toEqual(
      CONTROL_SURFACE_OPERATIONS.map(op => op.id).sort(),
    )
    for (const op of CONTROL_SURFACE_OPERATIONS) {
      expect(['canvas', 'host']).toContain(operationReach(op.id))
    }
  })

  it('keeps exactly the reviewed host operations', () => {
    const host = CONTROL_SURFACE_OPERATIONS.filter(op => operationReach(op.id) === 'host').map(
      op => op.id,
    )
    expect(host.sort()).toEqual([...HOST_OPERATIONS].sort())
  })

  it('never lets a mount-scoped or session operation reach the host', () => {
    for (const op of CONTROL_SURFACE_OPERATIONS) {
      if (op.id.endsWith('InMount') || op.id.startsWith('session.') || op.id.startsWith('node.')) {
        expect(operationReach(op.id), op.id).toBe('canvas')
      }
    }
  })

  it('fails closed: an unknown or inherited ID is canvas', () => {
    expect(operationReach('not.an.operation')).toBe('canvas')
    expect(operationReach('')).toBe('canvas')
    expect(operationReach('toString')).toBe('canvas')
    expect(operationReach('__proto__')).toBe('canvas')
  })
})
