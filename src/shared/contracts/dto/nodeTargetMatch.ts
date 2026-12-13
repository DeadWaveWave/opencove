import type { CanvasNodeSummaryDto, ReadableCanvasNodeKind } from './nodeControl'

/**
 * What every target of a write must still be when the Worker commits it: the kinds, the state, the
 * titles and the Spaces the caller selected by. A target that no longer matches is not written.
 * Each field is optional; an absent field asks nothing.
 */
export interface NodeTargetExpectations {
  /** 1–N distinct kinds; a target of another kind is refused (`reason: "unexpected_kind"`). */
  expectedKinds?: ReadableCanvasNodeKind[]
  /**
   * The state in the `--state` vocabulary of the target's kind (`nodeState`); a target in another
   * state is refused (`reason: "unexpected_state"`).
   */
  expectedState?: string
  /** Titles, compared as `titleMatches` does; a target titled otherwise is refused (`unexpected_title`). */
  expectedTitles?: string[]
  /** Space IDs, `null` for the root canvas; a target elsewhere is refused (`unexpected_space`). */
  expectedSpaceIds?: (string | null)[]
}

/** Why a target no longer matches, as `details.reason` of the refusal, in the order checked. */
export const NODE_TARGET_MISMATCH_REASONS = [
  'unexpected_kind',
  'unexpected_space',
  'unexpected_state',
  'unexpected_title',
] as const

export type NodeTargetMismatchReason = (typeof NODE_TARGET_MISMATCH_REASONS)[number]

type StateSource = Pick<CanvasNodeSummaryDto, 'kind' | 'status' | 'terminal' | 'data'>

const STATE_READERS: Partial<Record<string, (node: StateSource) => string | null>> = {
  terminal: node => node.terminal?.state ?? 'unknown',
  agent: node => node.status ?? null,
  task: node => node.data?.status ?? null,
}

/**
 * A node's state in the `--state` vocabulary of its kind (task: todo|doing|ai_done|done; terminal:
 * running|exited|unknown; agent: its status); null for kinds without one. One reading for the
 * CLI's filters and the Worker's check of what a write may still change.
 */
export function nodeState(node: StateSource): string | null {
  return STATE_READERS[node.kind]?.(node) ?? null
}

/** Exact, case-insensitive: the title a filter and the Worker's check compare. */
export function titleMatches(title: string | null | undefined, titles: readonly string[]): boolean {
  const wanted = (title ?? '').toLocaleLowerCase()
  return titles.some(candidate => candidate.toLocaleLowerCase() === wanted)
}
