import { useCallback, type Dispatch, type SetStateAction } from 'react'
import type { AddProjectRequest } from './useShellOverlayState'

export function useAddProjectRequest(
  openAddProjectWizard: (request?: AddProjectRequest) => void,
  setIsFocusNodeTargetZoomPreviewing: Dispatch<SetStateAction<boolean>>,
): (request?: AddProjectRequest) => void {
  return useCallback(
    (request?: AddProjectRequest): void => {
      setIsFocusNodeTargetZoomPreviewing(false)
      openAddProjectWizard(request)
    },
    [openAddProjectWizard, setIsFocusNodeTargetZoomPreviewing],
  )
}
