import { useMemo, useRef, useState, type JSX } from 'react'
import type { Node } from '@xyflow/react'
import { useTranslation } from '@app/renderer/i18n'
import { Button } from '@app/renderer/components/ui/Button'
import { RobotIcon } from '@app/renderer/components/ui/pixelIcons'
import { Popover } from '@app/renderer/components/ui/Popover'
import { canObserveAgentRunState } from '@contexts/workspace/domain/workspaceNodeRuntimeStatus'
import type { TerminalNodeData } from '../../../types'
import { useAgentNameWords } from '../../../utils/useAgentNameWords'
import { agentTileTitle } from '../view/farTiles'
import { SessionReplyField, type ReplyTarget } from './SessionReplyField'

/** An action of the selection bar: one message to every agent in it. Needs two of them. */
export function MessageSelectedAgents({
  nodes,
  windowIds,
}: {
  nodes: readonly Node<TerminalNodeData>[]
  /** The windows the selection stands for (collectSelectedWindowIds). */
  windowIds: ReadonlySet<string>
}): JSX.Element | null {
  const { t } = useTranslation()
  const words = useAgentNameWords()
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const [isOpen, setIsOpen] = useState(false)
  const targets = useMemo(
    () =>
      nodes.flatMap<ReplyTarget>(node =>
        windowIds.has(node.id) && node.data.agent && canObserveAgentRunState(node.data)
          ? [
              {
                nodeId: node.id,
                title: agentTileTitle(nodes, node, node.data.agent.provider, words),
                data: node.data,
              },
            ]
          : [],
      ),
    [nodes, windowIds, words],
  )
  // Once open it stays until you leave it: an agent that ends must not take the text along.
  if (targets.length < 2 && !isOpen) {
    return null
  }

  const label = t('agentReply.labelMany', { count: targets.length })

  return (
    <>
      <Button
        ref={buttonRef}
        variant="ghost"
        size="sm"
        data-testid="message-selected-agents"
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        onClick={() => setIsOpen(open => !open)}
      >
        <RobotIcon />
        {label}
      </Button>
      <Popover
        open={isOpen}
        anchorRef={buttonRef}
        side="top"
        align="center"
        role="dialog"
        aria-label={label}
        className="message-selected-agents"
        onDismiss={() => setIsOpen(false)}
      >
        <SessionReplyField targets={targets} autoFocus onDone={() => setIsOpen(false)} />
      </Popover>
    </>
  )
}
