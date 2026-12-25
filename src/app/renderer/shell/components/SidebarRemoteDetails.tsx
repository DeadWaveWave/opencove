import React, { useEffect, useId, useRef, useState } from 'react'
import { ServerIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { Popover } from '@app/renderer/components/ui/Popover'
import type { WorkspaceMountDetails } from '../hooks/useWorkspaceMountSummaries'

export function SidebarRemoteDetails({
  remote,
  onOpenChange,
}: {
  remote: WorkspaceMountDetails['remote']
  onOpenChange: (open: boolean) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const [isOpen, setIsOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const detailsId = useId()
  useEffect(() => {
    if (!remote) {
      setIsOpen(false)
    }
  }, [remote])
  useEffect(() => {
    onOpenChange(isOpen)
    return () => onOpenChange(false)
  }, [isOpen, onOpenChange])
  if (!remote) {
    return null
  }

  return (
    <>
      <IconButton
        ref={triggerRef}
        size="xs"
        className="workspace-sidebar__remote"
        data-testid="workspace-sidebar-remote"
        label={t('sidebar.remoteProject')}
        title={`${remote.displayName}\n${remote.rootPath}`}
        aria-expanded={isOpen}
        aria-controls={isOpen ? detailsId : undefined}
        onClick={() => setIsOpen(value => !value)}
      >
        <ServerIcon size={18} />
      </IconButton>
      <Popover
        open={isOpen}
        anchorRef={triggerRef}
        onDismiss={() => setIsOpen(false)}
        align="end"
        id={detailsId}
        className="workspace-sidebar__remote-details"
        role="note"
      >
        <strong>{remote.displayName}</strong>
        <code>{remote.rootPath}</code>
      </Popover>
    </>
  )
}
