import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  OPERATION_REACH,
  operationReach,
} from '../../../src/shared/contracts/controlSurface/operationReach'

// Every change to this list is a reviewed decision about what a delegated session may do.
const HOST_OPERATIONS = [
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
  'endpoint.remove',
  'endpoint.repair',
  'endpoint.sshConfigHosts',
  'endpoint.updateManagedSsh',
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
  'plugin.git.apply',
  'plugin.git.check',
  'plugin.git.install',
  'plugin.git.update',
  'plugin.install',
  'plugin.list',
  'plugin.preferences.get',
  'plugin.preferences.set',
  'plugin.reload',
  'plugin.repository.details',
  'plugin.rollback',
  'plugin.setEnabled',
  'plugin.skill.get',
  'plugin.source',
  'plugin.storage.get',
  'plugin.storage.set',
  'plugin.uninstall',
  'pty.debugCrashHost',
  'pty.listProfiles',
  'session.cleanupUnreferenced',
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
  'worker.webAccess.setSecurity',
  'worker.webAccess.setSettings',
]

describe('operation reach', () => {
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
        expect(operationReach(op.id), op.id).toBe(
          op.id === 'session.cleanupUnreferenced' ? 'host' : 'canvas',
        )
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
