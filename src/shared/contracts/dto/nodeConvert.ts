import type {
  CanvasNodeDetailDto,
  NodeLayoutWarningDto,
  NodeTaskPriority,
  NodeTaskStatus,
} from './nodeControl'

/** Kind conversions a person can make in the GUI; today only a note becomes a task. */
export const NODE_CONVERSION_TARGETS = ['task'] as const
export type NodeConversionTarget = (typeof NODE_CONVERSION_TARGETS)[number]

export interface ConvertNodeInput {
  nodeId: string
  to: NodeConversionTarget
  priority?: NodeTaskPriority
  status?: NodeTaskStatus
  dryRun?: boolean
}

export interface ConvertNodeResult {
  /** True when the node is (or, in a dry run, would be) converted; false when already a task. */
  changed: boolean
  dryRun?: true
  revision: number
  from: string
  node: CanvasNodeDetailDto
  warnings: NodeLayoutWarningDto[]
}
