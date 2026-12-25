import type { JSX, ReactNode } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { Button } from '@app/renderer/components/ui/Button'

/** The task card's bottom row: the sessions on the left, the run button on the right. */
export function TaskNodeFooter({
  sessions,
  onRunAgent,
}: {
  sessions: ReactNode
  onRunAgent: () => void
}): JSX.Element {
  const { t } = useTranslation()

  return (
    <div className="task-node__footer nodrag">
      {sessions}

      <Button
        size="sm"
        className="task-node__run-agent"
        data-testid="task-node-run-agent"
        onClick={event => {
          event.stopPropagation()
          onRunAgent()
        }}
      >
        {t('taskNode.runAgent')}
      </Button>
    </div>
  )
}
