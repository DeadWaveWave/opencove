import type { AgentProvider } from '@contexts/settings/domain/agentSettings'

export interface ProviderModelCatalogEntry {
  models: string[]
  source: string | null
  fetchedAt: string | null
  isLoading: boolean
  error: string | null
}

export type ProviderModelCatalog = Record<AgentProvider, ProviderModelCatalogEntry>

export type FocusRequest =
  | {
      kind: 'node'
      workspaceId: string
      nodeId: string
      sequence: number
      // Locating a node preserves input focus unless the caller explicitly requests it.
      focusInput?: boolean
    }
  | {
      kind: 'space'
      workspaceId: string
      spaceId: string
      sequence: number
    }
  // The camera fits every Space. The active Space is written by its owner (the document); this is
  // the request to move the camera, which no write of the active Space makes (#821).
  | {
      kind: 'allSpaces'
      workspaceId: string
      sequence: number
    }

export interface PersistNotice {
  tone: 'warning' | 'error'
  message: string
  // @compat managed-claude-worker-support
  kind?: 'recovery' | 'write' | 'compatibility' | 'connection'
}

export type ProjectContextMenuTarget =
  | {
      kind: 'project'
      workspaceId: string
    }
  | {
      kind: 'space'
      workspaceId: string
      spaceId: string
    }
  | {
      kind: 'agent'
      workspaceId: string
      nodeId: string
    }

export interface ProjectContextMenuState {
  workspaceId: string
  x: number
  y: number
  target?: ProjectContextMenuTarget
}

export interface ProjectMountManagerState {
  workspaceId: string
}

export interface ProjectDeleteConfirmationState {
  workspaceId: string
  workspaceName: string
}
