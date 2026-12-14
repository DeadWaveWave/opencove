import * as z from 'zod'
import { canvasCoordinate, canvasOffset } from '../canvasDomain'
import { createAppError } from '../../../../errors/appError'
import { spaceUpdateInput, normalizeSpaceUpdateInput } from '../spaceUpdateInput'
import {
  normalizeSpaceArchiveInput,
  normalizeSpaceMoveInput,
  normalizeSpaceNearReference,
  spaceArchiveInput,
  spaceMoveInput,
  spaceNearReference,
} from '../spaceLifecycleInput'
import { normalizeBootstrapInput } from '../workspaceBootstrapNormalize'
import { defineOperation } from '../defineOperation'
import { normalizeCreateChildPayload } from '../spaceCreateChildNormalize'
import { normalizeGetSpacePayload, normalizeListSpacesPayload } from '../spaceQueriesNormalize'
export const spaceCreateChildOperation = defineOperation({
  input: z.union([
    z.object({
      parentSpaceId: z.string().describe('Parent space identifier'),
      projectId: z
        .string()
        .nullish()
        .describe('Owning project identifier; omit to resolve from parent'),
      name: z.string().nullish().describe('Child space name'),
      initialNodeIds: z
        .array(z.string())
        .nullish()
        .describe('Node identifiers to move into the child'),
      rect: z
        .object({
          x: canvasCoordinate().describe('Horizontal canvas position'),
          y: canvasCoordinate().describe('Vertical canvas position'),
          width: canvasOffset().describe('Positive boundary width'),
          height: canvasOffset().describe('Positive boundary height'),
        })
        .or(z.array(z.unknown()))
        .nullish()
        .describe('Child boundary with positive width and height'),
      anchor: z
        .object({
          x: canvasCoordinate().describe('Horizontal anchor position'),
          y: canvasCoordinate().describe('Vertical anchor position'),
        })
        .or(z.array(z.unknown()))
        .nullish()
        .describe('Child anchor position'),
      dryRun: z.boolean().nullish().describe('Validate and report without saving'),
    }),
    z.array(z.unknown()),
  ]),
  normalize: normalizeCreateChildPayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeCreateChildPayload,
  errors: [
    'space.not_found',
    'common.invalid_input',
    'persistence.invalid_state',
    'persistence.unavailable',
    'persistence.io_failed',
  ],
  id: 'space.createChild',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Create a child space and move selected nodes into it',
})
export const spaceGetOperation = defineOperation({
  id: 'space.get',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'Get a space with its nodes and owning project',
  // @compat control-surface-legacy-validation
  // Legacy isRecord accepts arrays; raw normalization retains named array properties.
  input: z.union([z.looseObject({ spaceId: z.string() }), z.array(z.unknown())]),
  normalize: normalizeGetSpacePayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeGetSpacePayload,
  errors: ['space.not_found', 'persistence.unavailable'],
})
export const spaceListOperation = defineOperation({
  id: 'space.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List spaces and their nodes in the selected or active project',
  // @compat control-surface-legacy-validation
  // Legacy isRecord accepts arrays; raw normalization retains named array properties.
  input: z
    .union([z.looseObject({ projectId: z.string().nullish() }), z.array(z.unknown())])
    .nullish(),
  normalize: normalizeListSpacesPayload,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: normalizeListSpacesPayload,
  errors: ['persistence.unavailable'],
})

function normalizeNodeIds(nodeIds: string[]): string[] {
  const ids = [...new Set(nodeIds.map(id => id.trim()))]
  if (ids.some(id => !id)) {
    throw createAppError('common.invalid_input', { debugMessage: 'nodeIds must not be blank.' })
  }
  return ids
}

export const spaceCreateOperation = defineOperation({
  id: 'space.create',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Create a top-level space bound to the project default mount',
  input: z.object({
    projectId: z.string(),
    name: z.string(),
    directoryPath: z.string().optional(),
    nodeIds: z
      .array(z.string())
      .min(1)
      .max(50)
      .optional()
      .describe(
        'Nodes that become members: root-canvas nodes are wrapped in place, others moved in',
      ),
    allowOverlap: z
      .boolean()
      .optional()
      .describe('Accept a wrapping rectangle that newly overlaps a sibling space'),
    near: spaceNearReference
      .optional()
      .describe('Place beside this root space or root-canvas node; nodeIds are all moved in'),
    dryRun: z.boolean().optional().describe('Validate and report without saving'),
  }),
  normalize: ({ nodeIds, allowOverlap, near, dryRun, ...strings }) => ({
    ...normalizeBootstrapInput(strings),
    ...(nodeIds ? { nodeIds: normalizeNodeIds(nodeIds) } : {}),
    ...(allowOverlap ? { allowOverlap: true } : {}),
    ...(near ? { near: normalizeSpaceNearReference(near) } : {}),
    ...(dryRun ? { dryRun: true } : {}),
  }),
  errors: [
    'common.invalid_input',
    'node.not_found',
    'space.not_found',
    'layout.would_overlap',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
  ],
})

export const spaceUpdateOperation = defineOperation({
  id: 'space.update',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Rename a space or adjust its boundary around fixed contents',
  input: spaceUpdateInput,
  normalize: normalizeSpaceUpdateInput,
  errors: [
    'space.not_found',
    'layout.would_overlap',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})

export const spaceMoveOperation = defineOperation({
  id: 'space.move',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Move a space with everything in it, or change its parent space',
  input: spaceMoveInput,
  normalize: normalizeSpaceMoveInput,
  errors: [
    'space.not_found',
    'node.not_found',
    'layout.would_overlap',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})

export const spaceArchiveOperation = defineOperation({
  id: 'space.archive',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Archive a space subtree: stop its runtimes, remove it and save a record',
  input: spaceArchiveInput,
  normalize: normalizeSpaceArchiveInput,
  errors: [
    'space.not_found',
    'common.approved_path_required',
    'worktree.remove_uncommitted_changes',
    'worktree.list_worktrees_failed',
    'worktree.status_summary_failed',
    'worktree.git_unavailable',
    'worktree.not_a_git_repo',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})

export const spaceListArchivedOperation = defineOperation({
  id: 'space.listArchived',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: "List a project's space archive records, newest first",
  input: z.strictObject({
    projectId: z.string().trim().min(1).describe('Project whose archive records to list'),
  }),
  normalize: input => input,
  errors: ['project.not_found', 'persistence.unavailable'],
})

export const spaceOperations = [
  spaceUpdateOperation,
  spaceMoveOperation,
  spaceArchiveOperation,
  spaceCreateOperation,
  spaceCreateChildOperation,
  spaceGetOperation,
  spaceListOperation,
  spaceListArchivedOperation,
] as const
