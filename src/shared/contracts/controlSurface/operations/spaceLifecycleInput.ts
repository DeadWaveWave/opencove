import * as z from 'zod'
import { canvasCoordinate, canvasOffset } from './canvasDomain'
import type {
  ArchiveSpaceInput,
  MoveSpaceInput,
  SpaceMoveReference,
} from '../../dto/spaceLifecycle'
import { createAppError } from '../../../errors/appError'

function invalid(debugMessage: string): never {
  throw createAppError('common.invalid_input', { debugMessage })
}

function requiredId(value: string, name: string): string {
  const trimmed = value.trim()
  if (!trimmed) {
    invalid(`${name} must not be blank.`)
  }
  return trimmed
}

function finite(values: number[], name: string): void {
  if (!values.every(Number.isFinite)) {
    invalid(`${name} must contain finite numbers.`)
  }
}

const spaceRef = z.strictObject({
  kind: z.literal('space'),
  spaceId: z.string().describe('Space identifier'),
})

/** A Space or node to place a Space beside (`space move --near`, `space create --near`). */
export const spaceNearReference = z.union([
  spaceRef,
  z.strictObject({ kind: z.literal('node'), nodeId: z.string().describe('Node identifier') }),
])

/** Trims the reference's id; a blank id is invalid input. */
export function normalizeSpaceNearReference(near: SpaceMoveReference, field = 'near') {
  return near.kind === 'space'
    ? { kind: 'space' as const, spaceId: requiredId(near.spaceId, `${field}.spaceId`) }
    : { kind: 'node' as const, nodeId: requiredId(near.nodeId, `${field}.nodeId`) }
}

export const spaceMoveInput = z.strictObject({
  spaceId: z.string().describe('Identifier of the space to move with everything in it'),
  position: z
    .strictObject({
      x: canvasCoordinate().describe('New horizontal position of the space boundary'),
      y: canvasCoordinate().describe('New vertical position of the space boundary'),
    })
    .optional()
    .describe('Explicit top-left corner; contents keep their offsets'),
  by: z
    .strictObject({
      dx: canvasOffset().describe('Horizontal offset'),
      dy: canvasOffset().describe('Vertical offset'),
    })
    .optional()
    .describe('Relative offset; contents keep their offsets'),
  near: spaceNearReference.optional().describe('Place next to another space or node'),
  to: z
    .union([spaceRef, z.strictObject({ kind: z.literal('root') })])
    .optional()
    .describe('New parent: a space nests the target, root un-nests it'),
  allowOverlap: z
    .boolean()
    .optional()
    .describe('Accept a result that newly overlaps a sibling space'),
  dryRun: z.boolean().optional().describe('Validate and report the move without saving it'),
})

export function normalizeSpaceMoveInput(input: MoveSpaceInput): MoveSpaceInput {
  const placements = [input.position, input.by, input.near].filter(value => value !== undefined)
  if (placements.length > 1) {
    invalid('Choose one placement: position, by or near.')
  }
  if (placements.length === 0 && input.to === undefined) {
    invalid('Supply a placement (position, by or near) or a destination (to).')
  }
  if (input.position) {
    finite([input.position.x, input.position.y], 'position')
  }
  if (input.by) {
    finite([input.by.dx, input.by.dy], 'by')
  }
  const spaceId = requiredId(input.spaceId, 'spaceId')
  const near = input.near ? normalizeSpaceNearReference(input.near) : undefined
  const to =
    input.to?.kind === 'space'
      ? { kind: 'space' as const, spaceId: requiredId(input.to.spaceId, 'to.spaceId') }
      : input.to
  return {
    spaceId,
    ...(input.position ? { position: { ...input.position } } : {}),
    ...(input.by ? { by: { ...input.by } } : {}),
    ...(near ? { near } : {}),
    ...(to ? { to: { ...to } } : {}),
    ...(input.allowOverlap ? { allowOverlap: true } : {}),
    ...(input.dryRun ? { dryRun: true } : {}),
  }
}

export const spaceArchiveInput = z.strictObject({
  spaceId: z.string().describe('Identifier of the space to archive with its contained spaces'),
  dryRun: z.boolean().optional().describe('Report the full scope without changing anything'),
  deleteWorktree: z
    .boolean()
    .optional()
    .describe('Also remove the Git worktrees of spaces in scope; kept by default'),
  deleteBranch: z
    .boolean()
    .optional()
    .describe('Also delete the branches of removed worktrees; requires deleteWorktree'),
  discardUncommitted: z
    .boolean()
    .optional()
    .describe('Allow deletion to destroy uncommitted changes or unmerged branches'),
  includingSelf: z
    .boolean()
    .optional()
    .describe("Allow the scope to contain the caller's own node"),
})

export function normalizeSpaceArchiveInput(input: ArchiveSpaceInput): ArchiveSpaceInput {
  if (input.deleteBranch && !input.deleteWorktree) {
    invalid('deleteBranch requires deleteWorktree: a branch checked out in a worktree is kept.')
  }
  return {
    spaceId: requiredId(input.spaceId, 'spaceId'),
    ...(input.dryRun ? { dryRun: true } : {}),
    ...(input.deleteWorktree ? { deleteWorktree: true } : {}),
    ...(input.deleteBranch ? { deleteBranch: true } : {}),
    ...(input.discardUncommitted ? { discardUncommitted: true } : {}),
    ...(input.includingSelf ? { includingSelf: true } : {}),
  }
}
