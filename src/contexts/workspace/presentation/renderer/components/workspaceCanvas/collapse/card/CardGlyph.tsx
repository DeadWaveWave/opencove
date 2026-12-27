import type { JSX } from 'react'
import { PixelGlyph } from '@app/renderer/components/ui/PixelGlyph'
import type { PixelGlyphName } from '@app/renderer/components/ui/pixelGlyphs'
import type { TaskRuntimeStatus } from '../../../../types'
import { NodeKindIcon } from '../../../shared/NodeKindIcon'
import type { CardGlyph as CardGlyphValue } from './cardContent'

/** A task's glyph is its state: an empty box, a box with a dot, a dashed box with a tick, a tick. */
const TASK_GLYPHS: Record<TaskRuntimeStatus, PixelGlyphName> = {
  todo: 'taskTodo',
  doing: 'taskDoing',
  ai_done: 'taskReview',
  done: 'task',
}

export function CardGlyph({ glyph }: { glyph: CardGlyphValue }): JSX.Element {
  if (glyph.kind === 'task-status') {
    return (
      <PixelGlyph
        name={TASK_GLYPHS[glyph.status]}
        className="cove-node-kind-icon"
        data-cove-node-kind-icon="task"
        data-cove-task-status={glyph.status}
      />
    )
  }
  return <NodeKindIcon kind={glyph.nodeKind} provider={glyph.provider} pluginId={glyph.pluginId} />
}
