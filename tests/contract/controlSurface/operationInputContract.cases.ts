/**
 * Payloads for the input contract. Each entry of `operationPayloads` is a valid request; the spec
 * derives the rest by changing one place at a time (see `mutations`).
 */
export interface PayloadSeed {
  payload: unknown
  /** Root keys to change, when another seed of the operation already covers the others. */
  only?: readonly string[]
  /** Further requests that no single change of the payload reaches. */
  also?: Record<string, unknown>
}

const BUILD_ID = 'a'.repeat(64)
const runtimeBuild = {
  schemaVersion: 1,
  buildId: BUILD_ID,
  appVersion: '0.4.0',
  channel: 'dev',
  protocolVersion: 1,
  ptyProtocolVersion: 1,
  launchContractVersion: 1,
  dataSchemaVersion: 1,
}
const expectations = {
  expectedKinds: ['note'],
  expectedState: 'todo',
  expectedTitles: ['One'],
  expectedSpaceIds: ['space-1', null],
}
const frame = { x: 10, y: 20, width: 400, height: 300 }
const uri = 'file:///tmp/repo/a.txt'
const managedSsh = {
  host: ' devbox ',
  displayName: 'Dev',
  port: 22,
  username: 'user',
  remotePort: 4310,
  remotePlatform: 'posix',
}
const createShared = {
  space: { kind: 'spaceId', spaceId: 'space-1' },
  projectId: 'project-1',
  title: ' Title ',
  frame,
  allowOverlap: true,
}
const updateShared = { nodeId: 'node-1', title: ' Title ', frame }
const intentExpected = {
  activationId: 'activation-1',
  tuple: { resumeSessionId: 'conversation-1', resumeSessionIdVerified: true },
}
const launchInMount = {
  mountId: 'mount-1',
  cwdUri: 'file:///repo',
  prompt: 'hello',
  provider: 'claude-code',
  model: null,
  mode: 'new',
  resumeSessionId: null,
  agentFullAccess: true,
  codexReuseRunningAppServer: false,
  env: { TERM: 'xterm' },
  executablePathOverride: null,
  cols: 80,
  rows: 24,
}
const { mountId: _mountId, cwdUri: _cwdUri, ...launchInFolder } = launchInMount
const locators = [
  { kind: 'spaceId', spaceId: ' s ' },
  { kind: 'spaceName', name: ' n ', projectId: 'project-1' },
  { kind: 'workerBranch', worker: ' w ', branch: '-branch', projectId: null },
  { kind: 'workerPath', worker: 'w', path: '/repo' },
]
const maintenance: PayloadSeed[] = [
  {
    payload: { instanceId: 'instance-1', lease: 'lease-1' },
    also: {
      'another instance': { instanceId: 'other', lease: 'lease-1' },
      'longest lease': { instanceId: 'instance-1', lease: 'x'.repeat(128) },
      'lease too long': { instanceId: 'instance-1', lease: 'x'.repeat(129) },
    },
  },
]
const pluginOnly: PayloadSeed[] = [{ payload: { pluginId: 'sample' } }]
const nothing: PayloadSeed[] = [{ payload: null }]

export const operationPayloads: Record<string, readonly PayloadSeed[]> = {
  'agent.listSessions': [{ payload: { provider: 'codex', cwd: '/repo', limit: 20 } }],
  'auth.issueWebSessionTicket': [{ payload: { redirectPath: ' /canvas ' } }],
  'canvas.focus': [
    { payload: { target: { kind: 'node', nodeId: 'node-1' } } },
    ...locators.map(locator => ({ payload: { target: { kind: 'space', locator } } })),
  ],
  'endpoint.homeDirectory': [{ payload: { endpointId: ' remote-1 ' } }],
  'endpoint.list': [{ payload: {} }],
  'endpoint.overview.list': nothing,
  'endpoint.ping': [{ payload: { endpointId: ' remote-1 ', timeoutMs: 2500 } }],
  'endpoint.prepare': [{ payload: { endpointId: 'remote-1', runtimeBuild, reason: 'browse' } }],
  'endpoint.readDirectory': [{ payload: { endpointId: 'remote-1', path: '/repo' } }],
  'endpoint.register': [
    { payload: { hostname: ' 127.0.0.1 ', port: 4300, token: ' token ', displayName: 'Remote' } },
  ],
  'endpoint.registerManagedSsh': [{ payload: managedSsh }],
  'endpoint.remove': [{ payload: { endpointId: 'remote-1', expectedMountCount: 0 } }],
  'endpoint.repair': [{ payload: { endpointId: 'remote-1', runtimeBuild, action: 'retry' } }],
  'endpoint.sshConfigHosts': nothing,
  'endpoint.updateManagedSsh': [
    { payload: { endpointId: 'remote-1', ...managedSsh, remotePlatform: 'windows' } },
  ],
  'filesystem.canonicalPath': [{ payload: { path: '/tmp/repo' } }],
  'filesystem.copyEntry': [{ payload: { sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } }],
  'filesystem.copyEntryInMount': [
    { payload: { mountId: 'mount-1', sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } },
  ],
  'filesystem.createDirectory': [{ payload: { uri } }],
  'filesystem.createDirectoryInMount': [{ payload: { mountId: 'mount-1', uri } }],
  'filesystem.deleteEntry': [{ payload: { uri, recursive: true } }],
  'filesystem.deleteEntryInMount': [{ payload: { mountId: 'mount-1', uri, recursive: true } }],
  'filesystem.moveEntry': [{ payload: { sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } }],
  'filesystem.moveEntryInMount': [
    { payload: { mountId: 'mount-1', sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } },
  ],
  'filesystem.mutationCapabilities': nothing,
  'filesystem.readDirectory': [{ payload: { uri, maxEntries: 100 } }],
  'filesystem.readDirectoryInMount': [{ payload: { mountId: 'mount-1', uri, maxEntries: 100 } }],
  'filesystem.readFileBytes': [{ payload: { uri } }],
  'filesystem.readFileBytesInMount': [{ payload: { mountId: 'mount-1', uri } }],
  'filesystem.readFileText': [{ payload: { uri, maxBytes: 1024 } }],
  'filesystem.readFileTextInMount': [{ payload: { mountId: 'mount-1', uri, maxBytes: 1024 } }],
  'filesystem.renameEntry': [{ payload: { sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } }],
  'filesystem.renameEntryInMount': [
    { payload: { mountId: 'mount-1', sourceUri: uri, targetUri: 'file:///tmp/repo/b.txt' } },
  ],
  'filesystem.stat': [{ payload: { uri } }],
  'filesystem.statInMount': [{ payload: { mountId: 'mount-1', uri } }],
  'filesystem.writeFileText': [{ payload: { uri, content: 'hello', overwrite: true } }],
  'filesystem.writeFileTextInMount': [
    { payload: { mountId: 'mount-1', uri, content: 'hello', overwrite: true } },
  ],
  'gitWorktree.create': [
    {
      payload: {
        repoPath: '/tmp/repo',
        worktreesRoot: '/tmp/worktrees',
        branchMode: { kind: 'new', name: 'feature/test', startPoint: 'main' },
      },
      also: {
        'existing branch': {
          repoPath: '/tmp/repo',
          worktreesRoot: '/tmp/worktrees',
          branchMode: { kind: ' existing ', name: ' main ', startPoint: 123 },
        },
      },
    },
  ],
  'gitWorktree.createInMount': [
    {
      payload: {
        mountId: 'mount-1',
        worktreesRootUri: 'file:///tmp/repo/worktrees',
        branchMode: { kind: 'new', name: 'feature/test', startPoint: 'main' },
      },
      also: {
        'existing branch': {
          mountId: 'mount-1',
          worktreesRootUri: 'file:///repo/.opencove/worktrees',
          branchMode: { kind: 'existing', name: 'feature-a' },
        },
      },
    },
  ],
  'gitWorktree.getDefaultBranch': [{ payload: { repoPath: '/tmp/repo' } }],
  'gitWorktree.getDefaultBranchInMount': [{ payload: { mountId: 'mount-1' } }],
  'gitWorktree.graph': [{ payload: { repoPath: '/tmp/repo', limit: 50 } }],
  'gitWorktree.graphInMount': [{ payload: { mountId: 'mount-1', uri, limit: 50 } }],
  'gitWorktree.listBranches': [{ payload: { repoPath: '/tmp/repo' } }],
  'gitWorktree.listBranchesInMount': [{ payload: { mountId: 'mount-1' } }],
  'gitWorktree.listWorktrees': [{ payload: { repoPath: '/tmp/repo' } }],
  'gitWorktree.listWorktreesInMount': [{ payload: { mountId: 'mount-1' } }],
  'gitWorktree.remove': [
    {
      payload: {
        repoPath: '/tmp/repo',
        worktreePath: '/tmp/worktrees/feature',
        force: false,
        deleteBranch: true,
      },
    },
  ],
  'gitWorktree.removeInMount': [
    {
      payload: {
        mountId: 'mount-1',
        worktreeUri: 'file:///tmp/repo/worktrees/feature',
        force: false,
        deleteBranch: true,
      },
    },
  ],
  'gitWorktree.renameBranch': [
    {
      payload: {
        repoPath: '/tmp/repo',
        worktreePath: '/tmp/worktrees/feature',
        currentName: 'feature/old',
        nextName: 'feature/new',
      },
    },
  ],
  'gitWorktree.renameBranchInMount': [
    {
      payload: {
        mountId: 'mount-1',
        worktreeUri: 'file:///tmp/repo/worktrees/feature',
        currentName: 'feature/old',
        nextName: 'feature/new',
      },
    },
  ],
  'gitWorktree.statusSummary': [{ payload: { repoPath: '/tmp/repo' } }],
  'gitWorktree.statusSummaryInMount': [{ payload: { mountId: 'mount-1', uri } }],
  'gitWorktree.suggestNames': [
    {
      payload: {
        provider: 'codex',
        cwd: '/tmp/repo',
        spaceName: 'Feature',
        spaceNotes: 'Implement feature',
        model: '',
        tasks: [{ title: 'Task', requirement: 'Add coverage' }],
      },
      also: {
        'ignored task fields': {
          provider: 'codex',
          cwd: '/tmp/repo',
          spaceName: 'Feature',
          tasks: [{ title: 1, requirement: null }, { title: 'keep' }],
        },
      },
    },
  ],
  'integration.github.resolvePullRequests': [
    {
      payload: { repoPath: '/repo', branches: [' main ', 'feature', ''] },
      also: {
        '45 branches': {
          repoPath: '/repo',
          branches: Array.from({ length: 45 }, (_, i) => `b${i}`),
        },
      },
    },
  ],
  'integration.github.resolvePullRequestsInMount': [
    { payload: { mountId: 'mount-1', branches: [' main ', 'feature/test', ''] } },
  ],
  'mount.create': [
    {
      payload: {
        projectId: 'project-1',
        endpointId: 'local',
        rootPath: '/repo',
        name: 'Repo',
        approve: true,
      },
    },
  ],
  'mount.list': [{ payload: { projectId: 'project-1' } }],
  'mount.promote': [{ payload: { mountId: ' mount-1 ' } }],
  'mount.remove': [{ payload: { mountId: 'mount-1' } }],
  'mountTarget.resolve': [{ payload: { mountId: 'mount-1' } }],
  'node.create': [
    { payload: { ...createShared, kind: 'note', data: { text: 'hello' } } },
    {
      payload: {
        ...createShared,
        kind: 'task',
        data: { requirement: 'Fix', priority: 'high', status: 'doing', tags: ['a'] },
      },
      only: ['data'],
    },
    {
      payload: {
        ...createShared,
        kind: 'website',
        data: { url: 'example.com', pinned: false, sessionMode: 'shared', profileId: null },
      },
      only: ['data'],
    },
    {
      payload: {
        kind: 'agent',
        near: { nodeId: ' node-1 ', target: 'reference-container' },
        data: {
          prompt: 'hi',
          provider: 'codex',
          model: null,
          taskNodeId: 'task-1',
          agentFullAccess: true,
        },
      },
    },
    {
      payload: {
        ...createShared,
        kind: 'terminal',
        replaces: 'node-0',
        attemptId: 'attempt-1',
        data: { profileId: null, shell: null, command: 'pwd' },
      },
      only: ['data', 'replaces', 'attemptId'],
    },
    {
      payload: { ...createShared, kind: 'document', data: { path: '/repo/a.md' } },
      only: ['data'],
    },
    { payload: { ...createShared, kind: 'folder', data: { path: '/repo' } }, only: ['data'] },
    { payload: { kind: 'note', spaceId: 'space-1' }, also: spaceVariants() },
  ],
  'node.delete': [
    { payload: { nodeId: 'node-1', dryRun: true, includingSelf: true, ...expectations } },
    {
      payload: { nodeIds: [' node-1 ', 'node-2', 'node-1'] },
      also: { 'nodeId and nodeIds': { nodeId: 'node-1', nodeIds: ['node-2'] } },
    },
  ],
  'node.get': [{ payload: { nodeId: 'node-1' } }],
  'node.list': [
    { payload: { projectId: 'project-1', kind: 'note', spawnedByNodeId: ' node-0 ' } },
    ...locators.map(space => ({ payload: { space } })),
    {
      payload: null,
      also: Object.fromEntries(
        ['task', 'website', 'agent', 'terminal', 'plugin', 'document', 'folder', 'image', 'role']
          .map(kind => [`kind ${kind}`, { kind }] as const)
          .concat([['kind ["plugin"]', { kind: ['plugin'] as unknown as string }]]),
      ),
    },
  ],
  'node.update': [
    {
      payload: {
        ...updateShared,
        kind: 'note',
        data: { text: 'after' },
        labelColorOverride: 'none',
        allowOverlap: true,
        dryRun: true,
        ...expectations,
      },
    },
    {
      payload: {
        ...updateShared,
        kind: 'task',
        data: { requirement: 'Fix', priority: 'low', status: 'done', tags: [] },
      },
      only: ['data'],
    },
    { payload: { ...updateShared, kind: 'website', data: { pinned: true } }, only: ['data'] },
    { payload: { ...updateShared, kind: 'agent' }, only: ['title'], also: withData('agent') },
    { payload: { ...updateShared, kind: 'terminal' }, only: ['title'], also: withData('terminal') },
    { payload: { ...updateShared, kind: 'document' }, only: ['title'], also: withData('document') },
    { payload: { ...updateShared, kind: 'folder' }, only: ['title'], also: withData('folder') },
  ],
  'note.create': [
    {
      payload: {
        spaceId: 'space-1',
        title: ' Note ',
        text: ' hello ',
        x: 0,
        y: 1,
        width: 300,
        height: 200,
      },
      also: { 'outside the canvas': { spaceId: 'space-1', x: 9_999_999, width: 100 } },
    },
  ],
  'plugin.command.run': [
    {
      payload: {
        pluginId: ' sample ',
        projectId: 'project-1',
        nodeId: 'node-1',
        commandId: 'select',
        params: { a: [1, null] },
        viewId: 'view-1',
        context: { surface: 'commandCenter', projectId: 'project-1', spaceId: 'space-1' },
        expectedRevision: 'revision-1',
        expectedRuntimeGeneration: 1,
      },
      also: {
        'surface as a list': {
          pluginId: 'sample',
          commandId: 'select',
          context: { surface: ['commandCenter'] },
        },
        'node context': {
          pluginId: 'sample',
          commandId: 'select',
          context: { surface: 'node', projectId: 'first', nodeIds: [' n ', 'n'] },
        },
        'params not JSON': {
          pluginId: 'sample',
          commandId: 'select',
          params: { bad: undefined },
        },
      },
    },
  ],
  'plugin.details': pluginOnly,
  'plugin.discover': [{ payload: { query: '' } }, { payload: null }],
  'plugin.git.apply': [{ payload: { candidateId: 'candidate' } }],
  'plugin.git.check': [{ payload: { pluginId: 'sample', ref: 'main' } }],
  'plugin.git.install': [
    {
      payload: {
        repository: 'https://github.com/example/plugin.git',
        ref: 'main',
        directory: '.',
        build: { kind: 'pnpm', script: 'build', outputDirectory: 'dist' },
      },
      also: { 'local repository': { repository: '/repo/local plugin' } },
    },
  ],
  'plugin.git.update': [{ payload: { pluginId: 'sample', ref: 'main' } }],
  'plugin.host.request': [
    { payload: { viewId: 'view-1', operation: 'canvas.list', payload: { a: [1] } } },
  ],
  'plugin.install': [{ payload: { directory: '/repo/plugin' } }],
  'plugin.invoke': [{ payload: { viewId: 'view-1', method: 'run', params: { a: [1] } } }],
  'plugin.list': nothing,
  'plugin.preferences.get': pluginOnly,
  'plugin.preferences.set': [{ payload: { pluginId: 'sample', key: 'theme', value: 'dark' } }],
  'plugin.reload': pluginOnly,
  'plugin.repository.details': [{ payload: { repository: 'owner/repo' } }],
  'plugin.rollback': [{ payload: { pluginId: 'sample', revision: 'revision-1' } }],
  'plugin.setEnabled': [{ payload: { pluginId: 'sample', enabled: false } }],
  'plugin.sidebar.items': [
    {
      payload: {
        pluginId: 'sample',
        sectionId: 'section-1',
        projectId: 'project-1',
        expectedRevision: 'revision-1',
        expectedRuntimeGeneration: 1,
      },
    },
  ],
  'plugin.skill.get': [{ payload: { pluginId: 'sample', skillId: 'review' } }],
  'plugin.source': pluginOnly,
  'plugin.storage.get': [{ payload: { viewId: 'view-1', key: 'key-1', value: true } }],
  'plugin.storage.set': [{ payload: { viewId: 'view-1', key: 'key-1', value: true } }],
  'plugin.uninstall': pluginOnly,
  'plugin.view.close': [{ payload: { viewId: 'view-1' } }],
  'plugin.view.open': [
    {
      payload: {
        pluginId: 'sample',
        nodeId: 'node-1',
        workspaceId: 'project-1',
        directoryPath: '/repo',
        preview: true,
      },
    },
  ],
  'plugin.view.preferences.get': [{ payload: { viewId: 'view-1' } }],
  'plugin.view.preferences.set': [{ payload: { viewId: 'view-1', key: 'theme', value: 'dark' } }],
  'plugin.view.setTitle': [{ payload: { viewId: 'view-1', title: 'Title' } }],
  'plugin.window.list': [{ payload: { pluginId: 'sample', projectId: 'project-1' } }],
  'plugin.window.open': [
    {
      payload: {
        pluginId: 'sample',
        projectId: 'project-1',
        spaceId: 'space-1',
        anchor: { x: 1, y: 2 },
      },
      also: { 'existing node': { pluginId: 'sample', nodeId: 'node-1' } },
    },
  ],
  'project.list': [{ payload: {} }],
  'pty.listProfiles': nothing,
  'pty.spawn': [
    {
      payload: {
        cwd: '/repo',
        workspaceId: 'project-1',
        profileId: 'default',
        shell: '/bin/sh',
        command: 'echo',
        args: ['hi'],
        env: { TERM: 'xterm' },
        cols: 80,
        rows: 24,
      },
    },
  ],
  'pty.spawnInMount': [
    {
      payload: {
        mountId: 'mount-1',
        cwdUri: 'file:///repo',
        profileId: 'default',
        shell: '/bin/sh',
        command: 'echo',
        args: ['hello'],
        cols: 80,
        rows: 24,
        env: { TERM: 'xterm' },
      },
    },
  ],
  'session.attachAgentStateWatcher': [
    {
      payload: {
        sessionId: 'session-1',
        provider: 'claude-code',
        cwd: '/repo',
        launchMode: 'new',
        startedAtMs: 100,
        resumeSessionId: 'conversation-1',
      },
    },
  ],
  'session.detachAgentStateWatcher': [{ payload: { sessionId: 'session-1' } }],
  'session.launchAgent': [
    { payload: { ...launchInFolder, cwd: '/repo' } },
    { payload: { spaceId: ' space-1 ', prompt: '' } },
  ],
  'session.launchAgentInMount': [
    { payload: launchInMount },
    {
      payload: {
        mountId: 'mount-1',
        prompt: '',
        mode: 'resume',
        intent: {
          kind: 'resumeConversation',
          resumeSessionId: 'conversation-1',
          expected: intentExpected,
        },
      },
      only: ['mode', 'intent'],
      also: {
        'resume current': { mountId: 'mount-1', prompt: '', intent: { kind: 'resumeCurrent' } },
        'launch new': {
          mountId: 'mount-1',
          prompt: '',
          intent: { kind: 'launchNew', expected: intentExpected },
        },
      },
    },
  ],
  'session.list': nothing,
  'session.prepareOrRevive': [{ payload: { workspaceId: 'project-1', nodeIds: ['node-1'] } }],
  'session.presentationSnapshot': [{ payload: { sessionId: 'session-1' } }],
  'session.snapshot': [{ payload: { sessionId: 'session-1' } }],
  'session.spawnTerminal': [
    {
      payload: {
        spaceId: 'space-1',
        runtime: 'shell',
        command: 'echo',
        args: ['hi'],
        cols: 80,
        rows: 24,
      },
    },
  ],
  'session.stopNode': [
    {
      payload: {
        nodeId: 'node-1',
        sessionId: 'session-1',
        includingSelf: true,
        dryRun: true,
        ...expectations,
      },
      also: { agentOnly: { nodeId: 'node-1', sessionId: 'session-1', agentOnly: true } },
    },
  ],
  'session.terminalAgentActivity.list': nothing,
  'session.writeNode': [{ payload: { nodeId: ' node-1 ', sessionId: 'session-1', data: 'ls\n' } }],
  'space.createChild': [
    {
      payload: {
        parentSpaceId: 'space-1',
        projectId: 'project-1',
        name: ' Child ',
        initialNodeIds: ['n1', ' n1 ', ''],
        rect: { x: 0, y: 0, width: 400, height: 300 },
        anchor: { x: 0, y: 0 },
        dryRun: true,
      },
      also: { minimal: { parentSpaceId: 'space-1', initialNodeIds: ['agent-1', 'terminal-1'] } },
    },
  ],
  'space.get': [{ payload: { spaceId: 'space-1' } }],
  'space.list': [{ payload: { projectId: 'project-1' } }],
  'sync.readAgentNodePlaceholderScrollback': [{ payload: { nodeId: ' node-1 ' } }],
  'sync.readNodeScrollback': [{ payload: { nodeId: ' node-1 ' } }],
  'sync.readWorkspaceStateRaw': nothing,
  'sync.state': nothing,
  'sync.writeAgentNodePlaceholderScrollback': [
    { payload: { nodeId: ' node-1 ', scrollback: 'terminal output\r\n' } },
  ],
  'sync.writeNodeScrollback': [
    { payload: { nodeId: ' node-1 ', scrollback: 'terminal output\r\n' } },
  ],
  'sync.writeState': [
    {
      payload: {
        state: { version: 1, workspaces: [] },
        baseRevision: 0,
        allowEmptyWorkspaceOverwrite: false,
      },
    },
  ],
  'sync.writeWorkspaceStateRaw': [{ payload: { raw: '{"workspaces":[]}' } }],
  'system.capabilities': [{ payload: {} }],
  'system.homeDirectory': nothing,
  'system.ping': [{ payload: {} }],
  'worker.config.get': nothing,
  'worker.config.set': [
    {
      payload: {
        expectedUpdatedAt: '2026-11-07T00:00:00.000Z',
        value: {
          mode: 'remote',
          remote: { hostname: ' host ', port: 4310, token: ' token ' },
        },
      },
    },
    { payload: { expectedUpdatedAt: null, value: { mode: 'local', remote: null } } },
  ],
  'worker.maintenance.acquire': maintenance,
  'worker.maintenance.activate': maintenance,
  'worker.maintenance.release': maintenance,
  'worker.maintenance.status': nothing,
  'worker.maintenance.stop': maintenance,
  'worker.shutdown': nothing,
  'worker.webAccess.setSecurity': [
    { payload: { expectedUpdatedAt: null, value: { exposeOnLan: false, password: null } } },
  ],
  'worker.webAccess.setSettings': [
    { payload: { expectedUpdatedAt: null, value: { enabled: true, port: 0 } } },
  ],
  'workspace.allocateProjectPlaceholder': [{ payload: { projectId: 'project-1' } }],
  'workspace.approveRoot': [{ payload: { path: '/repo' } }],
  'workspace.ensureDirectory': [{ payload: { path: '/repo/child' } }],
  'worktree.archive': [{ payload: { spaceId: 'space-1', force: true, deleteBranch: false } }],
  'worktree.create': [
    {
      payload: { spaceId: 'space-1', name: 'feature/test', base: 'main', keepSpaceName: true },
      also: {
        'existing branch': { spaceId: 'space-1', branch: ' feature/test ' },
        'branch and name': { spaceId: 'space-1', branch: 'feature/test', name: 'other' },
      },
    },
  ],
  'worktree.list': [{ payload: { projectId: 'project-1' } }],
}

function spaceVariants(): Record<string, unknown> {
  return Object.fromEntries([
    ...locators.map(space => [`space ${space.kind}`, { kind: 'note', space }]),
    ['space and spaceId', { kind: 'note', space: locators[0], spaceId: 'space-1' }],
    ['unknown kind', { kind: 'plugin' }],
  ])
}

function withData(kind: string): Record<string, unknown> {
  return Object.fromEntries(
    [null, {}, { prompt: 'x' }].map(data => [
      `data ${JSON.stringify(data)}`,
      { ...updateShared, kind, data },
    ]),
  )
}

const long = 'x'.repeat(100_000)
/** JSON.parse, not a literal: that is how a request gets an own `__proto__` key. */
const ownProtoKey = JSON.parse('{"__proto__":{"nodeId":"node-1"}}') as Record<string, unknown>
const deep = JSON.parse(`${'['.repeat(500)}0${']'.repeat(500)}`) as unknown

/** What replaces a field, or the whole payload. `1e400` is how JSON text produces Infinity. */
const values: readonly (readonly [string, unknown])[] = [
  ['undefined', undefined],
  ['null', null],
  ['false', false],
  ['true', true],
  ['0', 0],
  ['-1', -1],
  ['1.5', 1.5],
  ['1e300', 1e300],
  ['NaN', NaN],
  ['1e400', Infinity],
  ['""', ''],
  ['" "', ' '],
  ['"\\t\\n"', '\t\n'],
  ['"-flag"', '-flag'],
  ['" hello "', ' hello '],
  ['long', long],
  ['[]', []],
  ['["a",1," b ",""]', ['a', 1, ' b ', '']],
  ['deep', deep],
  ['{}', {}],
]
const itemChanges = ['null', '0', '""', '" "', '" hello "', '{}']
const uris = [
  ' file:///tmp/a ',
  'file:relative',
  'FILE:///tmp/a',
  'https://example.com',
  'file://host/a',
  'file:///a%ZZ',
  '-file:///a',
]
const envs: readonly (readonly [string, unknown])[] = [
  ['unusable names and values', { ' A ': ' x ', OPENCOVE_X: 'x', '-bad': 'x', BAD: 1 }],
  ['name of 257', { ['K'.repeat(257)]: 'x' }],
  ['value of 32769', { A: 'x'.repeat(32_769) }],
  ['201 entries', Object.fromEntries(Array.from({ length: 201 }, (_, i) => [`K${i}`, 'v']))],
]
const providers = ['claude-code', 'opencode', 'gemini', 'pi', 'kimi', ' codex ', 'unknown']

function fieldValues(key: string): readonly (readonly [string, unknown])[] {
  const named = (items: readonly string[]) =>
    items.map(item => [JSON.stringify(item), item] as const)
  return [
    ...values,
    ...(/uri$/i.test(key) ? named(uris) : []),
    ...(key === 'env' ? envs : []),
    ...(key === 'provider' ? named(providers) : []),
    ...(key === 'mode' ? named(['resume', ' resume ', 'new']) : []),
  ]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export interface Mutation {
  /** The changed field, dotted; empty for the payload itself. */
  at: string
  change: string
  payload: unknown
}

/** Every request one change away from `payload`, at every object level it has and in its lists. */
export function* mutations(
  payload: unknown,
  only?: readonly string[],
  at = '',
  rebuild: (value: unknown) => unknown = value => value,
): Generator<Mutation> {
  if (Array.isArray(payload) && payload.length) {
    for (const [change, value] of values.filter(([name]) => itemChanges.includes(name))) {
      yield { at: `${at}.0`, change, payload: rebuild([value, ...payload.slice(1)]) }
    }
    return
  }
  if (!isPlainObject(payload)) {
    return
  }
  yield { at, change: 'extra field', payload: rebuild({ ...payload, extraField: 1 }) }
  yield { at, change: 'own __proto__', payload: rebuild({ ...payload, ...ownProtoKey }) }
  for (const key of only ?? Object.keys(payload)) {
    const path = at ? `${at}.${key}` : key
    const rest = Object.fromEntries(Object.entries(payload).filter(([name]) => name !== key))
    yield { at: path, change: 'missing', payload: rebuild(rest) }
    for (const [change, value] of fieldValues(key)) {
      yield { at: path, change, payload: rebuild({ ...payload, [key]: value }) }
    }
    yield* mutations(payload[key], undefined, path, value => rebuild({ ...payload, [key]: value }))
  }
}

/** Requests that replace the payload as a whole. */
export const rootPayloads: readonly Mutation[] = [
  ...values,
  ['own __proto__ only', ownProtoKey] as const,
].map(([change, payload]) => ({ at: '', change, payload }))

/**
 * Operations older than this table that have no case yet. A new operation gets a case instead; one
 * that gains a case leaves the list.
 */
export const withoutCases: readonly string[] = [
  'activity.list',
  'agent.delivery.get',
  'agent.finalMessage',
  'agent.get',
  'agent.history.clear',
  'agent.list',
  'agent.prompt',
  'agent.reload',
  'agent.reload.claim',
  'agent.reload.complete',
  'canvas.arrange',
  'node.convert',
  'node.managedClaudeBinding',
  'node.move',
  'node.resolveCallerSelector',
  'note.append',
  'project.add',
  'project.remove',
  'project.rename',
  'pty.debugCrashHost',
  'session.cleanupUnreferenced',
  'session.finalMessage',
  'session.finalMessageForNode',
  'session.get',
  'session.kill',
  'settings.get',
  'settings.list',
  'settings.reset',
  'settings.set',
  'space.archive',
  'space.create',
  'space.listArchived',
  'space.move',
  'space.update',
  'system.operation.describe',
  'system.operations',
  'system.whoami',
  'task.claim',
  'task.release',
  'terminal.send',
  'website.control',
  'website.liveView.ack',
  'website.navigate',
]
