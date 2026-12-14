import type { CanvasNodeDetailDto } from './nodeControl'
export interface ClaimTaskInput {
  taskNodeId: string
  agentNodeId?: string
}
export interface ReleaseTaskInput {
  taskNodeId: string
  status?: 'todo' | 'ai_done' | 'done'
}
export interface TaskMutationResult {
  revision: number
  node: CanvasNodeDetailDto
  changed: boolean
  /** The task status before and after this write (older Workers omit it). */
  status?: { from: string | null; to: string | null }
  /**
   * A claim for an agent other than the caller: that agent is not told it holds the task
   * (`agent prompt` tells it). Absent when the caller claimed for itself.
   */
  notified?: false
  /** The agent the task was claimed for, with `notified`. */
  agent?: { id: string; title: string }
}
export interface AppendNoteInput {
  nodeId: string
  text: string
}
export interface AppendNoteResult {
  revision: number
  nodeId: string
  appendedBytes: number
  totalBytes: number
}
