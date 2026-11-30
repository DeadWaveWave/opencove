import type { TerminalNodeData } from '../types'
import { resolvePresentedNodeKind } from './agentPresentation'

/** Five checked colour families; windows in one family are told apart by their icons. */
export type WindowKindFamily = 'ai' | 'shell' | 'plan' | 'knowledge' | 'media' | 'neutral'

/** Derived from what a window is, never saved: an agent running in a terminal counts as AI. */
export function resolveWindowKindFamily(data: TerminalNodeData): WindowKindFamily {
  const kind = resolvePresentedNodeKind(data)
  switch (kind) {
    case 'agent':
    case 'role':
      return 'ai'
    case 'terminal':
      return 'shell'
    case 'task':
      return 'plan'
    case 'note':
    case 'document':
      return 'knowledge'
    case 'website':
    case 'image':
      return 'media'
    case 'folder':
    case 'plugin':
      return 'neutral'
    default: {
      // Kinds are validated where nodes are loaded; an unexpected value still renders as neutral.
      const _exhaustive: never = kind
      void _exhaustive
      return 'neutral'
    }
  }
}
