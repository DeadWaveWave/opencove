import type { JSX } from 'react'
import { NodeKindIcon } from '../../../shared/NodeKindIcon'
import type { CardGlyph as CardGlyphValue } from './cardContent'

export function CardGlyph({ glyph }: { glyph: CardGlyphValue }): JSX.Element {
  return glyph.kind === 'task-status' ? (
    <NodeKindIcon kind="task" taskStatus={glyph.status} />
  ) : (
    <NodeKindIcon kind={glyph.nodeKind} provider={glyph.provider} pluginId={glyph.pluginId} />
  )
}
