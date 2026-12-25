import { useCallback, useState } from 'react'

type Point = { x: number; y: number }

/** Where the add-project popover opens when nothing on screen asked for it. */
const DEFAULT_ADD_PROJECT_ANCHOR: Point = { x: 24, y: 64 }

export interface AddProjectRequest {
  anchor?: Point
  /** A folder on this computer to add right away, for one that was dropped on the window. */
  localPath?: string
}

export function useShellOverlayState(): {
  isCommandCenterOpen: boolean
  isControlCenterOpen: boolean
  isPerformanceMonitorOpen: boolean
  isIssueReportOpen: boolean
  isWorkspaceSearchOpen: boolean
  isSpaceArchivesOpen: boolean
  isAddProjectWizardOpen: boolean
  isAgentActivityOpen: boolean
  addProjectWizardAnchor: Point
  addProjectWizardLocalPath: string | null
  hasBlockingOverlay: boolean
  toggleCommandCenter: () => void
  closeCommandCenter: () => void
  toggleControlCenter: () => void
  closeControlCenter: () => void
  togglePerformanceMonitor: () => void
  closePerformanceMonitor: () => void
  toggleIssueReport: () => void
  closeIssueReport: () => void
  openWorkspaceSearch: () => void
  closeWorkspaceSearch: () => void
  openSpaceArchives: () => void
  closeSpaceArchives: () => void
  openAddProjectWizard: (request?: AddProjectRequest) => void
  closeAddProjectWizard: () => void
  setAgentActivityOpen: (open: boolean) => void
  closeTransientOverlays: () => void
} {
  const [isCommandCenterOpen, setIsCommandCenterOpen] = useState(false)
  const [isControlCenterOpen, setIsControlCenterOpen] = useState(false)
  const [isPerformanceMonitorOpen, setIsPerformanceMonitorOpen] = useState(false)
  const [isIssueReportOpen, setIsIssueReportOpen] = useState(false)
  const [isWorkspaceSearchOpen, setIsWorkspaceSearchOpen] = useState(false)
  const [isSpaceArchivesOpen, setIsSpaceArchivesOpen] = useState(false)
  const [isAddProjectWizardOpen, setIsAddProjectWizardOpen] = useState(false)
  // The header's agent list: it shares the top right with the control center, so one closes the other.
  const [isAgentActivityOpen, setIsAgentActivityOpen] = useState(false)
  const [addProjectRequest, setAddProjectRequest] = useState<AddProjectRequest>({})

  const closeCommandCenter = useCallback((): void => setIsCommandCenterOpen(false), [])
  const closeControlCenter = useCallback((): void => setIsControlCenterOpen(false), [])
  const closePerformanceMonitor = useCallback((): void => setIsPerformanceMonitorOpen(false), [])
  const closeIssueReport = useCallback((): void => setIsIssueReportOpen(false), [])
  const closeWorkspaceSearch = useCallback((): void => setIsWorkspaceSearchOpen(false), [])
  const closeSpaceArchives = useCallback((): void => setIsSpaceArchivesOpen(false), [])
  const closeAddProjectWizard = useCallback((): void => setIsAddProjectWizardOpen(false), [])

  const closeTransientOverlays = useCallback((): void => {
    setIsCommandCenterOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsControlCenterOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsIssueReportOpen(false)
    setIsAddProjectWizardOpen(false)
    setIsAgentActivityOpen(false)
  }, [])

  const toggleCommandCenter = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsControlCenterOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsIssueReportOpen(false)
    setIsCommandCenterOpen(open => !open)
  }, [])

  const toggleControlCenter = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsCommandCenterOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsIssueReportOpen(false)
    setIsControlCenterOpen(open => !open)
  }, [])

  const togglePerformanceMonitor = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsCommandCenterOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsControlCenterOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsIssueReportOpen(false)
    setIsPerformanceMonitorOpen(open => !open)
  }, [])

  const toggleIssueReport = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsCommandCenterOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsControlCenterOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsIssueReportOpen(open => !open)
  }, [])

  const openWorkspaceSearch = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsCommandCenterOpen(false)
    setIsControlCenterOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsSpaceArchivesOpen(false)
    setIsIssueReportOpen(false)
    setIsWorkspaceSearchOpen(true)
  }, [])

  const openSpaceArchives = useCallback((): void => {
    setIsAgentActivityOpen(false)
    setIsCommandCenterOpen(false)
    setIsWorkspaceSearchOpen(false)
    setIsControlCenterOpen(false)
    setIsPerformanceMonitorOpen(false)
    setIsIssueReportOpen(false)
    setIsSpaceArchivesOpen(true)
  }, [])

  const setAgentActivityOpen = useCallback((open: boolean): void => {
    if (open) {
      setIsCommandCenterOpen(false)
      setIsWorkspaceSearchOpen(false)
      setIsControlCenterOpen(false)
      setIsPerformanceMonitorOpen(false)
      setIsSpaceArchivesOpen(false)
      setIsIssueReportOpen(false)
    }
    setIsAgentActivityOpen(open)
  }, [])

  const openAddProjectWizard = useCallback(
    (request: AddProjectRequest = {}): void => {
      closeTransientOverlays()
      setAddProjectRequest(request)
      setIsAddProjectWizardOpen(true)
    },
    [closeTransientOverlays],
  )

  return {
    isCommandCenterOpen,
    isControlCenterOpen,
    isPerformanceMonitorOpen,
    isIssueReportOpen,
    isWorkspaceSearchOpen,
    isSpaceArchivesOpen,
    isAddProjectWizardOpen,
    isAgentActivityOpen,
    addProjectWizardAnchor: addProjectRequest.anchor ?? DEFAULT_ADD_PROJECT_ANCHOR,
    addProjectWizardLocalPath: addProjectRequest.localPath ?? null,
    hasBlockingOverlay:
      isCommandCenterOpen ||
      isControlCenterOpen ||
      isIssueReportOpen ||
      isWorkspaceSearchOpen ||
      isSpaceArchivesOpen,
    toggleCommandCenter,
    closeCommandCenter,
    toggleControlCenter,
    closeControlCenter,
    togglePerformanceMonitor,
    closePerformanceMonitor,
    toggleIssueReport,
    closeIssueReport,
    openWorkspaceSearch,
    closeWorkspaceSearch,
    openSpaceArchives,
    closeSpaceArchives,
    openAddProjectWizard,
    closeAddProjectWizard,
    setAgentActivityOpen,
    closeTransientOverlays,
  }
}
