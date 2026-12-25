import type { TerminalNodeData } from '../../types'
import { resolveWindowSignal } from '../../utils/windowSignal'

export type NodeCloseLoss = 'agentTurn' | 'note' | 'task' | 'role'

/**
 * What closing a window takes away for good, or null when nothing is lost: a finished Agent can be
 * resumed, a file and a website are still there, and a document saves itself before it closes.
 */
export function resolveNodeCloseLoss(data: TerminalNodeData): NodeCloseLoss | null {
  if (data.task) {
    return 'task'
  }
  if (data.role) {
    return 'role'
  }
  if (data.note?.text.trim()) {
    return 'note'
  }
  const signal = resolveWindowSignal(data)
  return signal === 'working' || signal === 'waiting' ? 'agentTurn' : null
}
