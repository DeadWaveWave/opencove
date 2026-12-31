import type { CONTROL_SURFACE_OPERATIONS } from '../../../../shared/contracts/controlSurface/operations'

export type OperationId = (typeof CONTROL_SURFACE_OPERATIONS)[number]['id']

/**
 * What an operation does, for deciding who may call it with a session grant:
 * - `read`: queries that change nothing.
 * - `canvas`: create, change or remove canvas content (nodes, notes, Spaces, plugin windows).
 * - `runtime`: processes, files and Git (sessions, terminals, agents, worktrees).
 * - `coordinate`: work between agents (prompts, task claims).
 * - `configure`: what a person can configure in the GUI (plugins, preferences).
 * - `human`: decisions about the installation (approving folders, endpoints, mounts, Worker and
 *   web access, typing into another session); the Operator level may make them. The Worker's own
 *   runtime (`servedToAppOnly`) also needs the person's `agentWorkerAccess` setting.
 *
 * Making new plugin code run needs the Operator level too, but whether a plugin call does that
 * depends on its input and the plugin's state (enable vs disable; publishing over an enabled vs a
 * disabled plugin), so those operations are `configure` with a constraint in `sessionGrantPolicy.ts`.
 * - `internal`: OpenCove's own plumbing (sync documents, maintenance, observation, debugging).
 *
 * The record is exhaustive over the operation registry: a new operation without a class fails
 * `pnpm check`. When in doubt, choose the stricter class.
 */
export type OperationClass =
  | 'read'
  | 'canvas'
  | 'runtime'
  | 'coordinate'
  | 'configure'
  | 'human'
  | 'internal'

export const OPERATION_CLASSES = {
  'activity.list': 'read',
  'agent.delivery.get': 'read',
  'agent.finalMessage': 'read',
  'agent.get': 'read',
  'agent.history.clear': 'runtime',
  'agent.list': 'read',
  'agent.listSessions': 'read',
  'agent.prompt': 'coordinate',
  'agent.reload': 'runtime',
  'agent.reload.claim': 'internal',
  'agent.reload.complete': 'internal',
  'auth.issueWebSessionTicket': 'human',
  'canvas.arrange': 'canvas',
  'canvas.focus': 'canvas',
  'endpoint.homeDirectory': 'read',
  'endpoint.list': 'read',
  'endpoint.overview.list': 'read',
  'endpoint.ping': 'read',
  'endpoint.prepare': 'human',
  'endpoint.readDirectory': 'human',
  'endpoint.register': 'human',
  'endpoint.registerManagedSsh': 'human',
  'endpoint.remove': 'human',
  'endpoint.repair': 'human',
  'endpoint.sshConfigHosts': 'read',
  'endpoint.updateManagedSsh': 'human',
  'filesystem.canonicalPath': 'read',
  'filesystem.copyEntry': 'runtime',
  'filesystem.copyEntryInMount': 'runtime',
  'filesystem.createDirectory': 'runtime',
  'filesystem.createDirectoryInMount': 'runtime',
  'filesystem.deleteEntry': 'runtime',
  'filesystem.deleteEntryInMount': 'runtime',
  'filesystem.moveEntry': 'runtime',
  'filesystem.moveEntryInMount': 'runtime',
  'filesystem.mutationCapabilities': 'read',
  'filesystem.readDirectory': 'read',
  'filesystem.readDirectoryInMount': 'read',
  'filesystem.readFileBytes': 'read',
  'filesystem.readFileBytesInMount': 'read',
  'filesystem.readFileText': 'read',
  'filesystem.readFileTextInMount': 'read',
  'filesystem.renameEntry': 'runtime',
  'filesystem.renameEntryInMount': 'runtime',
  'filesystem.stat': 'read',
  'filesystem.statInMount': 'read',
  'filesystem.writeFileText': 'runtime',
  'filesystem.writeFileTextInMount': 'runtime',
  'gitWorktree.create': 'runtime',
  'gitWorktree.createInMount': 'runtime',
  'gitWorktree.getDefaultBranch': 'read',
  'gitWorktree.getDefaultBranchInMount': 'read',
  'gitWorktree.graph': 'read',
  'gitWorktree.graphInMount': 'read',
  'gitWorktree.listBranches': 'read',
  'gitWorktree.listBranchesInMount': 'read',
  'gitWorktree.listWorktrees': 'read',
  'gitWorktree.listWorktreesInMount': 'read',
  'gitWorktree.remove': 'runtime',
  'gitWorktree.removeInMount': 'runtime',
  'gitWorktree.renameBranch': 'runtime',
  'gitWorktree.renameBranchInMount': 'runtime',
  'gitWorktree.statusSummary': 'read',
  'gitWorktree.statusSummaryInMount': 'read',
  'gitWorktree.suggestNames': 'read',
  'integration.github.resolvePullRequests': 'read',
  'integration.github.resolvePullRequestsInMount': 'read',
  'mount.create': 'human',
  'mount.list': 'read',
  'mount.promote': 'human',
  'mount.remove': 'human',
  'mountTarget.resolve': 'read',
  'node.convert': 'canvas',
  'node.create': 'canvas',
  'node.delete': 'canvas',
  'node.get': 'read',
  'node.list': 'read',
  'node.managedClaudeBinding': 'read',
  'node.move': 'canvas',
  'node.resolveCallerSelector': 'read',
  'node.update': 'canvas',
  'note.append': 'canvas',
  'note.create': 'canvas',
  'plugin.command.run': 'configure',
  'plugin.details': 'read',
  'plugin.discover': 'configure',
  'plugin.git.apply': 'configure',
  'plugin.git.check': 'configure',
  'plugin.git.install': 'configure',
  'plugin.git.update': 'configure',
  'plugin.host.request': 'internal',
  'plugin.install': 'configure',
  'plugin.invoke': 'internal',
  'plugin.list': 'read',
  'plugin.preferences.get': 'read',
  'plugin.preferences.set': 'configure',
  'plugin.reload': 'configure',
  'plugin.repository.details': 'configure',
  'plugin.rollback': 'configure',
  'plugin.setEnabled': 'configure',
  'plugin.sidebar.items': 'internal',
  'plugin.skill.get': 'read',
  'plugin.source': 'read',
  'plugin.storage.get': 'read',
  'plugin.storage.set': 'configure',
  'plugin.uninstall': 'configure',
  'plugin.view.close': 'canvas',
  'plugin.view.open': 'internal',
  'plugin.view.preferences.get': 'read',
  'plugin.view.preferences.set': 'configure',
  'plugin.view.setTitle': 'canvas',
  'plugin.window.list': 'read',
  'plugin.window.open': 'configure',
  'project.add': 'human',
  'project.list': 'read',
  'project.remove': 'configure',
  'project.rename': 'configure',
  'pty.debugCrashHost': 'internal',
  'pty.listProfiles': 'read',
  'pty.spawn': 'runtime',
  'pty.spawnInMount': 'runtime',
  'session.attachAgentStateWatcher': 'internal',
  'session.cleanupUnreferenced': 'internal',
  'session.detachAgentStateWatcher': 'internal',
  'session.finalMessage': 'read',
  'session.finalMessageForNode': 'read',
  'session.get': 'read',
  'session.kill': 'runtime',
  'session.launchAgent': 'runtime',
  'session.launchAgentInMount': 'runtime',
  'session.list': 'read',
  'session.prepareOrRevive': 'internal',
  'session.presentationSnapshot': 'read',
  'session.snapshot': 'read',
  'session.spawnTerminal': 'runtime',
  'session.stopNode': 'runtime',
  'session.terminalAgentActivity.list': 'read',
  'session.writeNode': 'human',
  'settings.get': 'read',
  'settings.list': 'read',
  'settings.reset': 'configure',
  'settings.set': 'configure',
  'space.archive': 'canvas',
  'space.create': 'canvas',
  'space.createChild': 'canvas',
  'space.get': 'read',
  'space.list': 'read',
  'space.listArchived': 'read',
  'space.move': 'canvas',
  'space.update': 'canvas',
  'sync.readAgentNodePlaceholderScrollback': 'read',
  'sync.readNodeScrollback': 'read',
  'sync.readWorkspaceStateRaw': 'internal',
  'sync.state': 'internal',
  'sync.writeAgentNodePlaceholderScrollback': 'internal',
  'sync.writeNodeScrollback': 'internal',
  'sync.writeState': 'internal',
  'sync.writeWorkspaceStateRaw': 'internal',
  'system.capabilities': 'read',
  'system.homeDirectory': 'read',
  'system.operation.describe': 'read',
  'system.operations': 'read',
  'system.ping': 'read',
  'system.whoami': 'read',
  'task.claim': 'coordinate',
  'task.release': 'coordinate',
  'terminal.send': 'runtime',
  'website.control': 'runtime',
  'website.navigate': 'canvas',
  'website.liveView.ack': 'internal',
  'worker.config.get': 'human',
  'worker.config.set': 'human',
  'worker.maintenance.acquire': 'internal',
  'worker.maintenance.activate': 'internal',
  'worker.maintenance.release': 'internal',
  'worker.maintenance.status': 'internal',
  'worker.maintenance.stop': 'internal',
  'worker.shutdown': 'human',
  'worker.webAccess.setSecurity': 'human',
  'worker.webAccess.setSettings': 'human',
  'workspace.allocateProjectPlaceholder': 'human',
  'workspace.approveRoot': 'human',
  'workspace.ensureDirectory': 'internal',
  'worktree.archive': 'runtime',
  'worktree.create': 'runtime',
  'worktree.list': 'read',
} as const satisfies Record<OperationId, OperationClass>

/**
 * The Worker's own runtime: the HTTP transport serves it to the private bearer, and to a session
 * grant the grant policy admitted. A Web session and a web-role listener never reach it.
 */
export function requiresPrivateBearer(id: string): boolean {
  return id.startsWith('worker.')
}

/**
 * The Worker's own runtime and web session tickets: what the app's own bearer is served, and a
 * session grant only at the Operator level while the person's `agentWorkerAccess` setting is on.
 * The grant policy and the HTTP transport decide on the same set, so discovery never shows as
 * allowed an operation the transport would refuse.
 */
export function servedToAppOnly(id: string): boolean {
  return requiresPrivateBearer(id) || id === 'auth.issueWebSessionTicket'
}

/** Unregistered ids are `internal`: never available to a grant. */
export function operationClass(id: string): OperationClass {
  return Object.hasOwn(OPERATION_CLASSES, id) ? OPERATION_CLASSES[id as OperationId] : 'internal'
}
