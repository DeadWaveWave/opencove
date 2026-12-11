import { createAppError } from '../../../errors/appError'
import type { RemoveProjectInput, RenameProjectInput } from '../../dto/projectControl'

function requiredText(value: string, name: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    throw createAppError('common.invalid_input', { debugMessage: `Invalid ${name}.` })
  }
  return trimmed
}

export function normalizeProjectRenameInput(input: RenameProjectInput): RenameProjectInput {
  return {
    projectId: requiredText(input.projectId, 'projectId'),
    name: requiredText(input.name, 'name'),
  }
}

export function normalizeProjectRemoveInput(input: RemoveProjectInput): RemoveProjectInput {
  return {
    projectId: requiredText(input.projectId, 'projectId'),
    dryRun: input.dryRun === true,
    includingSelf: input.includingSelf === true,
  }
}
