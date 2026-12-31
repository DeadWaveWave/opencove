import type { UnlistedNodeDto } from '../../../shared/contracts/dto/nodeControl'
import type { CommandContext } from '../core/command'
import { visibleText } from '../core/visibleText'

const NAMED = 3

/** The result key for the windows a list leaves out; no key when there are none. */
export function unlistedNodesResult(nodes: UnlistedNodeDto[]): {
  unlistedNodes?: UnlistedNodeDto[]
} {
  return nodes.length ? { unlistedNodes: nodes } : {}
}

/** One stderr line for the windows of a kind this version does not know. */
export function noticeUnlistedNodes(ctx: CommandContext, nodes: UnlistedNodeDto[]): void {
  if (!nodes.length) {
    return
  }
  const one = nodes.length === 1
  const named = nodes
    .slice(0, NAMED)
    .map(({ title, kind }) => `${JSON.stringify(title)} (${kind})`)
    .join(', ')
  const rest = nodes.length - NAMED
  ctx.io.stderr.write(
    visibleText(
      `Notice: ${one ? '1 window is' : `${nodes.length} windows are`} not listed, because this version of OpenCove does not know ${one ? 'its' : 'their'} kind: ${named}${rest > 0 ? ` and ${rest} more` : ''}. Update OpenCove to work with ${one ? 'it' : 'them'}.`,
    ) + '\n',
  )
}
