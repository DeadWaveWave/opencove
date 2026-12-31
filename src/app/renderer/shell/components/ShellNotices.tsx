import React from 'react'
import { AgentAccessNotice } from './AgentAccessNotice'
import { PersistNoticeRow } from './PersistNoticeRow'

/**
 * What the shell has to say for longer than a moment, in a row of its own under the canvas. The
 * live region is always there: many screen readers do not read out one that comes with its text.
 */
export function ShellNotices({
  isSidebarOpen,
  onOpenSettings,
}: React.ComponentProps<typeof PersistNoticeRow> &
  React.ComponentProps<typeof AgentAccessNotice>): React.JSX.Element {
  return (
    <div className="app-shell__notices" aria-live="polite">
      <PersistNoticeRow isSidebarOpen={isSidebarOpen} />
      <AgentAccessNotice onOpenSettings={onOpenSettings} />
    </div>
  )
}
