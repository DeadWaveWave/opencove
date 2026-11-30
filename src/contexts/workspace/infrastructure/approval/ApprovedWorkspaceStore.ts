import { app } from 'electron'
import { resolve } from 'node:path'
import {
  createApprovedWorkspaceStoreForPath,
  type CacheableApprovedWorkspaceStore,
} from './ApprovedWorkspaceStoreCore'

export type { ApprovedWorkspaceStore } from './ApprovedWorkspaceStoreCore'

export function createApprovedWorkspaceStore(): CacheableApprovedWorkspaceStore {
  const storePath = resolve(app.getPath('userData'), 'approved-workspaces.json')
  return createApprovedWorkspaceStoreForPath(storePath)
}
