export {
  applyRuntimeObservation,
  bindWorkspaceDocumentStore,
  commitCanvasDocument,
  hydrateWorkspaceList,
  mergeHydratedNodes,
  registerWorkspaceDocumentPersistFlush,
  replaceFromSync,
  removeWorkspaceSpaceArchiveRecord,
  repairWorkspaceSpaces,
  setWorkspaceActiveSpace,
  setWorkspaceMinimapVisible,
} from './store/workspaceDocumentCommands'
export {
  isSameComparablePath,
  resolveSpaceMountContext,
  spellSpaceDirectory,
} from './components/workspaceCanvas/hooks/spaceMountLaunchContext'
export { publishProjectMounts } from './store/useProjectMountsStore'
export { repairPlaceholderExpectations } from './components/workspaceCanvas/windowDirectory'
export {
  isMacLikePlatform,
  resolveEffectiveWheelZoomModifierKey,
  resolveWheelZoomDelta,
} from './components/workspaceCanvas/hooks/useTrackpadGestures.helpers'
export { useCanvasCommitProbe } from './components/shared/windowCommitProbe'
export { createWorkerCapabilitiesReader } from './utils/workerCapabilitiesApi'
export { resetTerminalScrollbackCapability } from './utils/persistence/terminalScrollbackPublication'
export { approveWorkspaceRoot, killPreparedSession } from './utils/terminalPreparationApi'
export { applyWebsiteLiveViewIntent } from './websiteWindowApi'
export { claimAgentReloadRequest } from './utils/agentReloadClaimApi'
export { resolveAgentTitlePresentation } from './utils/agentTitle'
