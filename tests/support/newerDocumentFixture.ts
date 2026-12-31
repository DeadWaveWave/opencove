import { DEFAULT_AGENT_SETTINGS } from '@contexts/settings/domain/agentSettings'

/** A document as a version writes it that has a window type this one does not know. */
export function newerDocument() {
  return {
    formatVersion: 1,
    activeWorkspaceId: 'workspace',
    settings: { ...DEFAULT_AGENT_SETTINGS, language: 'zh-CN' as const },
    workspaces: [
      {
        id: 'workspace',
        name: 'Workspace',
        path: '/repo',
        nodes: [
          {
            id: 'node',
            title: 'Board',
            position: { x: 0, y: 0 },
            width: 100,
            height: 100,
            kind: 'whiteboard',
            task: { strokes: [1, 2, 3] },
          },
        ],
        spaces: [],
      },
    ],
  }
}
