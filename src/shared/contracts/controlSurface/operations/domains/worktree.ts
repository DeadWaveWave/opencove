import {
  normalizeArchiveWorktreePayload,
  normalizeCreateWorktreePayload,
  normalizeListWorktreesPayload,
} from '../worktreeNormalize'
import * as z from 'zod'
import { defineOperation } from '../defineOperation'
export const worktreeArchiveOperation = defineOperation({
  id: 'worktree.archive',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Remove a space worktree and rebind the space to the project root',
  // @compat control-surface-legacy-validation
  // Legacy isRecord accepts arrays; raw normalization retains named array properties.
  input: z.union([
    z.looseObject({
      spaceId: z.string(),
      force: z.boolean().nullish(),
      deleteBranch: z.boolean().nullish(),
    }),
    z.array(z.unknown()),
  ]),
  normalize: normalizeArchiveWorktreePayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeArchiveWorktreePayload,
  errors: [
    'space.not_found',
    'worktree.remove_failed',
    'worktree.list_worktrees_failed',
    'worktree.status_summary_failed',
    'worktree.remove_uncommitted_changes',
    'worktree.remove_branch_cleanup_failed',
    'worktree.remove_directory_cleanup_failed',
    'worktree.git_unavailable',
    'worktree.not_a_git_repo',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
export const worktreeCreateOperation = defineOperation({
  id: 'worktree.create',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Create and approve a Git worktree and bind the space to it',
  // @compat control-surface-legacy-validation
  // Legacy isRecord accepts arrays; raw normalization retains named array properties.
  input: z.union([
    z.looseObject({
      spaceId: z.string(),
      // Legacy optionalString maps non-strings to null.
      name: z.unknown().optional(),
      base: z.string().nullish().describe('Branch or ref the new branch starts at; default HEAD'),
      branch: z
        .string()
        .nullish()
        .describe('Existing branch to check out instead of creating one; excludes name and base'),
      keepSpaceName: z
        .boolean()
        .nullish()
        .describe('Leave the Space name alone instead of naming it after the branch'),
    }),
    z.array(z.unknown()),
  ]),
  normalize: normalizeCreateWorktreePayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeCreateWorktreePayload,
  errors: [
    'space.not_found',
    'worktree.create_failed',
    'worktree.repo_has_no_commits',
    'worktree.list_worktrees_failed',
    'worktree.git_unavailable',
    'worktree.not_a_git_repo',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
export const worktreeListOperation = defineOperation({
  id: 'worktree.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List Git worktrees for the selected or active project',
  // @compat control-surface-legacy-validation
  // Legacy isRecord accepts arrays; raw normalization retains named array properties.
  input: z
    .union([
      z.looseObject({
        // Legacy optionalString maps non-strings to null.
        projectId: z.unknown().optional(),
      }),
      z.array(z.unknown()),
    ])
    .nullish(),
  normalize: normalizeListWorktreesPayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeListWorktreesPayload,
  errors: [
    'worktree.list_worktrees_failed',
    'worktree.git_unavailable',
    'worktree.not_a_git_repo',
    'persistence.unavailable',
    'persistence.invalid_state',
    'persistence.io_failed',
  ],
})
export const worktreeOperations = [
  worktreeArchiveOperation,
  worktreeCreateOperation,
  worktreeListOperation,
] as const
