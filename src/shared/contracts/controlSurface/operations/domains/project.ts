import * as z from 'zod'
import { normalizeBootstrapInput } from '../workspaceBootstrapNormalize'
import { defineOperation } from '../defineOperation'
import {
  normalizeProjectRemoveInput,
  normalizeProjectRenameInput,
} from '../projectControlNormalize'
export const projectListOperation = defineOperation({
  id: 'project.list',
  kind: 'query',
  scope: 'read',
  availability: 'always',
  summary: 'List persisted projects and identify the active project',
  input: z.union([
    z.looseObject({}),
    // This no-argument query accepts and preserves any payload, including non-JSON numbers.
    z.unknown(),
  ]),
  normalize: (payload: unknown) => payload ?? null,
  compat: 'control-surface-legacy-validation',
  legacyNormalize: (payload: unknown) => payload ?? null,
  errors: ['persistence.unavailable'],
})

export const projectAddOperation = defineOperation({
  id: 'project.add',
  kind: 'command',
  scope: 'admin',
  availability: 'always',
  summary: 'Add a local directory as a project with its default mount and space',
  input: z.object({ path: z.string(), name: z.string().optional() }),
  normalize: input => normalizeBootstrapInput(input),
  errors: ['persistence.invalid_state', 'persistence.io_failed', 'persistence.unavailable'],
})

export const projectRenameOperation = defineOperation({
  id: 'project.rename',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Rename a project; the same name is a successful no-op',
  input: z.strictObject({
    projectId: z.string().describe('Identifier of the project to rename'),
    name: z.string().describe('Nonblank project name; surrounding whitespace is removed'),
  }),
  normalize: normalizeProjectRenameInput,
  errors: [
    'project.not_found',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})

export const projectRemoveOperation = defineOperation({
  id: 'project.remove',
  kind: 'command',
  scope: 'interact',
  availability: 'always',
  summary: 'Remove a project and stop its sessions; files on disk stay untouched',
  input: z.strictObject({
    projectId: z.string().describe('Identifier of the project to remove'),
    dryRun: z
      .boolean()
      .optional()
      .describe('Report what would be removed and stopped; write nothing'),
    includingSelf: z
      .boolean()
      .optional()
      .describe('Allow removing the project that contains the calling node'),
  }),
  normalize: normalizeProjectRemoveInput,
  errors: [
    'project.not_found',
    'project.contains_caller',
    'persistence.invalid_state',
    'persistence.io_failed',
    'persistence.unavailable',
    'persistence.payload_too_large',
  ],
})

export const projectOperations = [
  projectAddOperation,
  projectListOperation,
  projectRenameOperation,
  projectRemoveOperation,
] as const
