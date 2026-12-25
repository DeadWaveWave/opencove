import type { JSX } from 'react'
import { AgentProviderMark, hasAgentProviderMark } from '@app/renderer/components/AgentProviderMark'
import { PixelGlyph } from '@app/renderer/components/ui/PixelGlyph'
import type { PixelGlyphName } from '@app/renderer/components/ui/pixelGlyphs'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { TaskRuntimeStatus, WorkspaceNodeKind } from '../../types'
import { PluginIcon } from '@contexts/plugins/presentation/renderer/PluginIcon'

/** Each window kind's pixel glyph (Tide): colour always comes with a pixel icon. */
const NODE_KIND_GLYPHS: Record<Exclude<WorkspaceNodeKind, 'plugin'>, PixelGlyphName> = {
  terminal: 'terminal',
  agent: 'ai',
  note: 'note',
  task: 'task',
  role: 'role',
  website: 'website',
  image: 'image',
  document: 'document',
  folder: 'folder',
}

/** A task is a box, and what is inside says where it is: empty, a dot, a dashed box, a tick. */
const TASK_STATUS_GLYPHS: Record<TaskRuntimeStatus, PixelGlyphName> = {
  todo: 'taskTodo',
  doing: 'taskDoing',
  ai_done: 'taskReview',
  done: 'task',
}

/**
 * A window's kind icon. An Agent whose provider is known shows that vendor's mark in the AI kind
 * colour (owner, 2026-11-06), so the vendor reads at a glance while the colour still names the kind.
 * In the same way one certain task shows its state; without a status the icon means tasks at large.
 */
export function NodeKindIcon({
  kind,
  className,
  pluginId,
  provider = null,
  taskStatus = null,
}: {
  kind: WorkspaceNodeKind
  className?: string
  /** Kept for callers that pass a document or folder path; the glyph names the kind only. */
  filePath?: string
  pluginId?: string
  /** The Agent's provider; ignored for other kinds. */
  provider?: AgentProvider | null
  /** The state of one certain task; leave it out for tasks at large. */
  taskStatus?: TaskRuntimeStatus | null
}): JSX.Element {
  const iconClassName = ['cove-node-kind-icon', className].filter(Boolean).join(' ')
  if (kind === 'plugin') {
    return <PluginIcon pluginId={pluginId ?? ''} className={iconClassName} />
  }
  if (kind === 'agent' && provider && hasAgentProviderMark(provider)) {
    return (
      <AgentProviderMark
        provider={provider}
        className={iconClassName}
        data-cove-part="icon"
        data-cove-kind="agent"
        data-cove-node-kind-icon="agent"
        data-agent-provider={provider}
      />
    )
  }
  return (
    <PixelGlyph
      name={taskStatus ? TASK_STATUS_GLYPHS[taskStatus] : NODE_KIND_GLYPHS[kind]}
      className={iconClassName}
      data-cove-part="icon"
      data-cove-kind={kind}
      data-cove-node-kind-icon={kind}
      data-cove-task-status={taskStatus ?? undefined}
    />
  )
}
