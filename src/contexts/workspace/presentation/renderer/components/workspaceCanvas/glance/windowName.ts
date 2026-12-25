import type { TerminalNodeData, WorkspaceNodeKind } from '../../../types'
import { useWebsiteWindowStore } from '../../../store/useWebsiteWindowStore'
import { usePluginNodeTitle } from '../nodeTypes.plugin'
import { readGlanceLines } from './glanceText'

export interface NamedWindow {
  id: string
  title: string
  data: TerminalNodeData
}

/** What the page and the plugin in a window call themselves right now. */
interface LiveNames {
  page: string | null | undefined
  plugin: string
}

/** Where a page lives, without how it is reached or which part of the site it is. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url.trim()
  }
}

/** The kinds that a title alone does not name. */
const NAMES: Partial<
  Record<WorkspaceNodeKind, (window: Omit<NamedWindow, 'id'>, live: LiveNames) => string>
> = {
  note: ({ title, data }) =>
    title.trim() ? title : (readGlanceLines(data.note?.text ?? '')[0]?.text ?? ''),
  role: ({ title, data }) => data.role?.roleName || title,
  website: ({ title, data }, { page }) => page || title || hostOf(data.website?.url ?? ''),
  plugin: (_, { plugin }) => plugin,
}

/** What a window is called on every card that stands for it. */
export function useWindowName({ id, title, data }: NamedWindow): string {
  const page = useWebsiteWindowStore(state => state.runtimeByNodeId[id]?.title)
  const plugin = usePluginNodeTitle(id, data)
  return NAMES[data.kind]?.({ title, data }, { page, plugin }) ?? title
}
