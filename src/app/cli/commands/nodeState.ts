import type { CanvasNodeSummaryDto } from '../../../shared/contracts/dto/nodeControl'
import { usage } from '../core/errors'
import { workerLacksTerminalRuns } from './terminalRun'

/** The --state vocabulary per kind: one meaning for node list, node delete and terminal list. */
export const NODE_STATES_BY_KIND = {
  terminal: ['running', 'exited', 'unknown'],
  agent: ['running', 'standby', 'waiting', 'restoring', 'exited', 'failed', 'stopped'],
  task: ['todo', 'doing', 'ai_done', 'done'],
} as const satisfies Record<string, readonly string[]>

type StatefulKind = keyof typeof NODE_STATES_BY_KIND

function isStatefulKind(kind: unknown): kind is StatefulKind {
  return typeof kind === 'string' && Object.hasOwn(NODE_STATES_BY_KIND, kind)
}

/** The states of each kind, in one line; printed once, in the selectors help topic. */
export const NODE_STATES_HELP = Object.entries(NODE_STATES_BY_KIND)
  .map(([kind, states]) => `${kind}: ${states.join('|')}`)
  .join('; ')

export const stateOptionDescription =
  'Only nodes in this state; needs --kind (states: opencove help selectors)'

/** Reject a --state that the chosen --kind cannot have, before any request. */
export function validateStateFilter(kind: unknown, state: unknown): void {
  if (state === undefined) {
    return
  }
  if (kind === undefined) {
    usage(
      '--state needs --kind: the same word means different things for different kinds.',
      `Valid states by kind: ${NODE_STATES_HELP}.`,
    )
  }
  if (!isStatefulKind(kind)) {
    usage(
      `${String(kind)} nodes have no state to filter by.`,
      `--state applies to ${Object.keys(NODE_STATES_BY_KIND).join(', ')}.`,
    )
  }
  const states: readonly string[] = NODE_STATES_BY_KIND[kind]
  if (!states.includes(String(state))) {
    usage(
      `Unknown ${kind} state ${JSON.stringify(state)}.`,
      `Valid ${kind} states: ${states.join(', ')}.`,
    )
  }
}

const STATE_READERS: Partial<Record<string, (node: CanvasNodeSummaryDto) => string | null>> = {
  terminal: node => node.terminal?.state ?? 'unknown',
  agent: node => node.status ?? null,
  task: node => node.data?.status ?? null,
}

/** A node's state in the --state vocabulary of its kind; null for kinds without one. */
export function nodeState(node: CanvasNodeSummaryDto): string | null {
  return STATE_READERS[node.kind]?.(node) ?? null
}

/** Kinds whose state comes from a Worker run record that an older Worker does not send. */
const RUN_RECORD_PRESENT: Partial<Record<string, (node: CanvasNodeSummaryDto) => boolean>> = {
  terminal: node => node.terminal !== undefined,
}

export function filterByState<T extends CanvasNodeSummaryDto>(nodes: T[], state: unknown): T[] {
  if (state === undefined) {
    return nodes
  }
  // Without run records every live terminal would read as unknown: refuse like terminal list.
  if (nodes.some(node => RUN_RECORD_PRESENT[node.kind]?.(node) === false)) {
    throw workerLacksTerminalRuns()
  }
  return nodes.filter(node => nodeState(node) === state)
}
