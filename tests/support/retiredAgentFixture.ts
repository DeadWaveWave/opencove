import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'

const RUN_AT = '2026-06-01T10:00:00.000Z'
const canvasWindow = (id: string, fields: Record<string, unknown>) => ({
  id,
  title: id,
  position: { x: 40, y: 80 },
  width: 640,
  height: 480,
  ...fields,
})

/** A workspace as 0.6.0 saved it, which names the removed Gemini agent in every place that can. */
export function documentOfRemovedAgent() {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'workspace',
    settings: {
      ...DEFAULT_AGENT_SETTINGS,
      language: 'zh-CN',
      defaultProvider: 'gemini',
      agentProviderOrder: ['gemini', 'codex', 'claude-code'],
      agentFullAccess: false,
    },
    workspaces: [
      {
        id: 'workspace',
        name: 'Workspace',
        path: '/repo',
        nodes: [
          canvasWindow('agent', {
            kind: 'agent',
            terminalProviderHint: 'gemini',
            sidebarSortOrder: 2,
            agent: { provider: 'gemini', prompt: 'Review', executionDirectory: '/repo' },
          }),
          canvasWindow('terminal', {
            kind: 'terminal',
            terminalProviderHint: 'gemini',
            agent: {
              provider: 'gemini',
              resumeSessionId: 'conversation-1',
              resumeSessionIdVerified: true,
            },
          }),
          canvasWindow('task', {
            kind: 'task',
            task: {
              requirement: 'Fix the login page',
              agentSessions: [
                {
                  id: 'session-1',
                  provider: 'gemini',
                  prompt: 'Find the cause',
                  model: 'gemini-2.5-pro',
                  effectiveModel: 'gemini-2.5-pro',
                  resumeSessionId: 'conversation-2',
                  resumeSessionIdVerified: true,
                  boundDirectory: '/repo',
                  lastDirectory: '/repo',
                  createdAt: RUN_AT,
                  lastRunAt: RUN_AT,
                  endedAt: RUN_AT,
                  exitCode: 0,
                  status: 'exited',
                },
              ],
            },
          }),
          canvasWindow('role', {
            kind: 'role',
            task: {
              roleId: 'reviewer',
              roleName: 'Reviewer',
              promptTemplate: '{{input}}',
              input: 'Check the diff',
              selectedProvider: 'gemini',
              runHistory: [
                {
                  id: 'run-1',
                  input: 'Check the first diff',
                  prompt: 'Check the first diff',
                  outputFormat: '',
                  provider: 'gemini',
                  createdAt: RUN_AT,
                },
              ],
            },
          }),
        ],
        spaces: [{ id: 'space', name: 'Space', nodeIds: ['agent', 'terminal', 'task', 'role'] }],
        spaceArchiveRecords: [
          {
            id: 'archive',
            archivedAt: RUN_AT,
            space: { id: 'archived-space', name: 'Login page' },
            nodes: [
              {
                id: 'archived-agent',
                kind: 'agent',
                title: 'gemini · review',
                frame: { position: { x: 0, y: 0 }, size: { width: 640, height: 480 } },
                provider: 'gemini',
                prompt: 'Review the login page',
                model: 'gemini-2.5-pro',
                resumeSessionId: 'conversation-3',
                resumeSessionIdVerified: true,
                executionDirectory: '/repo',
                status: 'exited',
              },
            ],
          },
        ],
      },
    ],
  }
}

interface ReadNode {
  id: string
  kind: string
  agent?: unknown
  terminalProviderHint?: unknown
  task: { selectedProvider?: unknown; agentSessions?: unknown[]; runHistory?: unknown[] } | null
}

interface ReadDocument {
  settings: { defaultProvider?: unknown }
  workspaces: Array<{ nodes: ReadNode[]; spaceArchiveRecords: Array<{ nodes: unknown[] }> }>
}

/** What each place that named the removed agent says after a client has read the document. */
export function placesOfRemovedAgent(document: unknown) {
  const { settings, workspaces } = document as ReadDocument
  const [workspace] = workspaces
  const node = (id: string) => workspace?.nodes.find(candidate => candidate.id === id)
  const window = (id: string) => [
    node(id)?.kind,
    node(id)?.agent ?? null,
    node(id)?.terminalProviderHint,
  ]
  return {
    settings: settings.defaultProvider,
    agent: window('agent'),
    terminal: window('terminal'),
    role: node('role')?.task?.selectedProvider,
    taskSession: node('task')?.task?.agentSessions?.[0],
    roleRun: node('role')?.task?.runHistory?.[0],
    archived: workspace?.spaceArchiveRecords[0]?.nodes[0],
  }
}

/** What can still be started no longer names the agent; what tells of a past run is unchanged. */
export const PLACES_AFTER_READING = {
  agent: ['terminal', null, null],
  terminal: ['terminal', null, null],
  role: null,
  taskSession: {
    provider: 'gemini',
    prompt: 'Find the cause',
    model: 'gemini-2.5-pro',
    resumeSessionId: 'conversation-2',
    resumeSessionIdVerified: true,
    exitCode: 0,
  },
  roleRun: { provider: 'gemini', prompt: 'Check the first diff' },
  archived: {
    provider: 'gemini',
    title: 'gemini · review',
    prompt: 'Review the login page',
    resumeSessionId: 'conversation-3',
    resumeSessionIdVerified: true,
  },
}
