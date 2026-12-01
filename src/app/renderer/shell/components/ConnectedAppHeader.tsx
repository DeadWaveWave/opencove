import React from 'react'
import { useAppHeaderActivity } from '../hooks/useAppHeaderActivity'
import {
  selectActiveWorkspaceName,
  selectActiveWorkspacePath,
  useAppStoreSelection,
} from '../store/appStoreSelectors'
import { AppHeader } from './AppHeader'

/**
 * The header with what it shows of the documents selected here: the shown workspace's name and
 * path, the viewport's Space and the agent activity. The shell passes the rest.
 */
export function ConnectedAppHeader(
  props: Omit<
    React.ComponentProps<typeof AppHeader>,
    'activeWorkspaceName' | 'activeWorkspacePath' | 'activeSpaceName' | 'agentActivity'
  >,
): React.JSX.Element {
  const activeWorkspaceName = useAppStoreSelection(selectActiveWorkspaceName)
  const activeWorkspacePath = useAppStoreSelection(selectActiveWorkspacePath)
  const { activeSpaceName, agentActivity } = useAppHeaderActivity()
  return (
    <AppHeader
      {...props}
      activeWorkspaceName={activeWorkspaceName}
      activeWorkspacePath={activeWorkspacePath}
      activeSpaceName={activeSpaceName}
      agentActivity={agentActivity}
    />
  )
}
