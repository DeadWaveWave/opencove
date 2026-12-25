import { isValidTerminalBackgroundMode } from './terminalBackgroundSettings'
import type {
  AgentCustomModelByProvider,
  AgentCustomModelEnabledByProvider,
  AgentCustomModelOptionsByProvider,
} from './agentSettings.customModels'
import { normalizeAgentExecutablePathOverrideByProvider } from './agentSettings.executables'
import {
  AGENT_PROVIDERS,
  isTaskTitleAgentProvider,
  isValidProvider,
  resolveDefaultFirstAgentProviderOrder,
  type AgentProvider,
} from './agentSettings.providers'
import { normalizeFocusNodeTargetZoom } from './focusNodeTargetZoom'
import { normalizeSidebarCollapsedIds } from './sidebarTreeSettings'
import { normalizeSidebarViewSettings } from './sidebarViewSettings'
import { normalizePixelEffectSettings } from './pixelEffectSettings'
import { normalizeWindowAppearanceSettings } from './windowAppearanceSettings'
import { normalizeNotificationSettings } from './notificationSettings'
import { normalizeDisabledPluginIds, normalizePluginContributions } from './pluginSettings'
import { isValidUiLanguage, normalizeUiTheme } from './uiSettings'
import {
  isValidUpdateChannel,
  isValidUpdatePolicy,
  normalizeUpdatePolicyForChannel,
} from './updateSettings'
import { normalizeKeybindingOverrides } from './keybindings'
import {
  isValidViewportTransition,
  isValidCanvasInputMode,
  isValidCanvasWheelBehavior,
  isValidCanvasWheelZoomModifier,
  isValidStandardWindowSizeBucket,
  isValidNodeExpandBehavior,
} from './canvasSettings'
import {
  areNormalizedSettingsValuesEqual,
  isRecord,
  normalizeBoolean,
  normalizeIntegerInRange,
  normalizeTextValue,
  normalizeUniqueStringArray,
  normalizeUniqueStringArrayWithFallback,
} from './settingsNormalization'
import {
  normalizeTaskPromptTemplates,
  normalizeTaskPromptTemplatesByWorkspaceId,
} from './taskPromptTemplates'
import { normalizeQuickCommands } from './quickCommands'
import { normalizeQuickPhrases } from './quickPhrases'
import { normalizeAgentEnvByProvider } from './agentEnv'
import { normalizeProjectRolesByWorkspaceId } from './projectRoles'
import { normalizeWebsiteWindowPolicy } from './websiteWindowSettings'
import { normalizeBrowserMode, normalizeBrowserSearchEngineId } from './browserSettings'
import { DEFAULT_AGENT_SETTINGS } from './agentSettings.defaults'
import { normalizeTerminalDisplayReference } from './terminalDisplayCalibration'
import type { AgentSettings, TaskTitleProvider } from './agentSettings.types'
import { normalizeAgentControlLevel, normalizeAgentWorkerAccess } from './agentControlLevel'

export {
  FOCUS_NODE_TARGET_ZOOM_STEP,
  MAX_FOCUS_NODE_TARGET_ZOOM,
  MIN_FOCUS_NODE_TARGET_ZOOM,
} from './focusNodeTargetZoom'
export type { FocusNodeTargetZoom } from './focusNodeTargetZoom'
export { CANVAS_BACKGROUND_STYLES, type CanvasBackgroundStyle } from './canvasBackgroundSettings'
export {
  AGENT_PROVIDERS,
  SELECTABLE_AGENT_PROVIDERS,
  EXPERIMENTAL_AGENT_PROVIDERS,
  TASK_TITLE_PROVIDERS,
  WORKTREE_NAME_SUGGESTION_PROVIDERS,
  isSelectableAgentProvider,
  isTaskTitleAgentProvider,
  isValidProvider,
  isWorktreeNameSuggestionProvider,
  mergeSelectableAgentProviderOrder,
  normalizeAgentProviderOrder,
  normalizeSelectableAgentProviderOrder,
  resolveDefaultFirstAgentProviderOrder,
  resolveSelectableAgentProvider,
} from './agentSettings.providers'
export type {
  AgentProvider,
  SelectableAgentProvider,
  TaskTitleAgentProvider,
  WorktreeNameSuggestionAgentProvider,
} from './agentSettings.providers'
export type {
  AgentSettings,
  NotificationSettings,
  NotificationSound,
  PixelEffectSettings,
  PixelEffectToggle,
  TaskTitleProvider,
  TerminalProfileId,
} from './agentSettings.types'
export { NOTIFICATION_SOUNDS } from './agentSettings.types'
export {
  VIEWPORT_TRANSITIONS,
  CANVAS_INPUT_MODES,
  CANVAS_WHEEL_BEHAVIORS,
  CANVAS_WHEEL_ZOOM_MODIFIERS,
  STANDARD_WINDOW_SIZE_BUCKETS,
  NODE_EXPAND_BEHAVIORS,
} from './canvasSettings'
export type {
  ViewportTransition,
  CanvasInputMode,
  CanvasWheelBehavior,
  CanvasWheelZoomModifier,
  StandardWindowSizeBucket,
  NodeExpandBehavior,
} from './canvasSettings'
export {
  DEFAULT_UI_LANGUAGE,
  UI_LANGUAGES,
  UI_THEME_DESCRIPTORS,
  UI_THEMES,
  resolveSystemUiLanguage,
  resolveUiThemeBaseScheme,
} from './uiSettings'
export type { UiLanguage, UiTheme, UiThemeBaseScheme, UiThemeDescriptor } from './uiSettings'

export type { TerminalDisplayReference } from './terminalDisplayCalibration'
export const MIN_DEFAULT_TERMINAL_WINDOW_SCALE_PERCENT = 60
export const MAX_DEFAULT_TERMINAL_WINDOW_SCALE_PERCENT = 120
export const MIN_TERMINAL_FONT_SIZE = 10
export const MAX_TERMINAL_FONT_SIZE = 22
export const MIN_UI_FONT_SIZE = 14
export const MAX_UI_FONT_SIZE = 24
export const MIN_WORKSPACE_SEARCH_PANEL_WIDTH = 320
export const MAX_WORKSPACE_SEARCH_PANEL_WIDTH = 720

// @compat settings-legacy-fields
const MIN_LEGACY_UI_FONT_SCALE_PERCENT = 85
// @compat settings-legacy-fields
const MAX_LEGACY_UI_FONT_SCALE_PERCENT = 140

export { AGENT_PROVIDER_CAPABILITIES, AGENT_PROVIDER_LABEL } from './agentSettings.providerMeta'
export { UI_LANGUAGE_NATIVE_LABEL } from './agentSettings.uiLanguage'

export type { TaskPromptTemplate, TaskPromptTemplatesByWorkspaceId } from './taskPromptTemplates'
export type { QuickCommand } from './quickCommands'
export type { QuickPhrase } from './quickPhrases'
export type { AgentEnvByProvider, AgentEnvRow } from './agentEnv'
export type { ProjectRoleDefinition, ProjectRolesByWorkspaceId } from './projectRoles'
export type { AgentExecutablePathOverrideByProvider } from './agentSettings.executables'
export {
  resolveAgentExecutablePathOverride,
  resolveAgentLaunchEnv,
  resolveAgentModel,
  resolveTaskTitleModel,
  resolveTaskTitleProvider,
  resolveWorktreeNameSuggestionProvider,
} from './agentSettings.resolvers'

export { DEFAULT_AGENT_SETTINGS }

function isValidTaskTitleProvider(value: unknown): value is TaskTitleProvider {
  return value === 'default' || isTaskTitleAgentProvider(value)
}

// @compat settings-legacy-fields
/**
 * Saved settings without the key predate it, when agents always ran with full access. A new
 * install has nothing saved: no record, or the empty record persistence stores for it.
 */
const LEGACY_AGENT_FULL_ACCESS = true

export function normalizeAgentSettings(value: unknown): AgentSettings {
  if (!isRecord(value)) {
    return DEFAULT_AGENT_SETTINGS
  }

  const defaultProvider = isValidProvider(value.defaultProvider)
    ? value.defaultProvider
    : DEFAULT_AGENT_SETTINGS.defaultProvider
  const language = isValidUiLanguage(value.language)
    ? value.language
    : DEFAULT_AGENT_SETTINGS.language
  const savedUiTheme = normalizeUiTheme(value.uiTheme)
  const uiTheme = savedUiTheme ?? DEFAULT_AGENT_SETTINGS.uiTheme
  const pixelEffects = normalizePixelEffectSettings(value, savedUiTheme)
  const isPrimarySidebarCollapsed =
    normalizeBoolean(value.isPrimarySidebarCollapsed) ??
    DEFAULT_AGENT_SETTINGS.isPrimarySidebarCollapsed
  const workspaceSearchPanelWidth = normalizeIntegerInRange(
    value.workspaceSearchPanelWidth,
    DEFAULT_AGENT_SETTINGS.workspaceSearchPanelWidth,
    MIN_WORKSPACE_SEARCH_PANEL_WIDTH,
    MAX_WORKSPACE_SEARCH_PANEL_WIDTH,
  )
  const agentProviderOrder = resolveDefaultFirstAgentProviderOrder(
    value.agentProviderOrder,
    defaultProvider,
  )

  const codexReuseRunningAppServer =
    normalizeBoolean(value.codexReuseRunningAppServer) ??
    DEFAULT_AGENT_SETTINGS.codexReuseRunningAppServer
  const agentFullAccess =
    normalizeBoolean(value.agentFullAccess) ??
    (Object.keys(value).length > 0
      ? /* @compat settings-legacy-fields */ LEGACY_AGENT_FULL_ACCESS
      : DEFAULT_AGENT_SETTINGS.agentFullAccess)
  const defaultTerminalProfileId = normalizeTextValue(value.defaultTerminalProfileId)
  const agentExecutablePathOverrideByProvider = normalizeAgentExecutablePathOverrideByProvider(
    value.agentExecutablePathOverrideByProvider,
  )

  const enabledInput = isRecord(value.customModelEnabledByProvider)
    ? value.customModelEnabledByProvider
    : {}

  const customModelInput = isRecord(value.customModelByProvider) ? value.customModelByProvider : {}

  // @compat settings-legacy-fields
  const legacyModelInput = isRecord(value.modelByProvider) ? value.modelByProvider : {}

  const customModelEnabledByProvider = AGENT_PROVIDERS.reduce<
    AgentCustomModelEnabledByProvider<AgentProvider>
  >(
    (acc, provider) => {
      const normalizedEnabled = normalizeBoolean(enabledInput[provider])
      // @compat settings-legacy-fields
      const legacyModel = normalizeTextValue(legacyModelInput[provider])

      // @compat settings-legacy-fields
      acc[provider] = normalizedEnabled === null ? legacyModel.length > 0 : normalizedEnabled

      return acc
    },
    { ...DEFAULT_AGENT_SETTINGS.customModelEnabledByProvider },
  )

  const customModelByProvider = AGENT_PROVIDERS.reduce<AgentCustomModelByProvider<AgentProvider>>(
    (acc, provider) => {
      // @compat settings-legacy-fields
      const current = customModelInput[provider] ?? legacyModelInput[provider]
      acc[provider] = normalizeTextValue(current)
      return acc
    },
    { ...DEFAULT_AGENT_SETTINGS.customModelByProvider },
  )

  const optionsInput = isRecord(value.customModelOptionsByProvider)
    ? value.customModelOptionsByProvider
    : {}

  const customModelOptionsByProvider = AGENT_PROVIDERS.reduce<
    AgentCustomModelOptionsByProvider<AgentProvider>
  >(
    (acc, provider) => {
      const options = normalizeUniqueStringArray(optionsInput[provider])
      const selectedModel = customModelByProvider[provider]

      if (selectedModel.length > 0 && !options.includes(selectedModel)) {
        options.unshift(selectedModel)
      }

      acc[provider] = options
      return acc
    },
    AGENT_PROVIDERS.reduce<AgentCustomModelOptionsByProvider<AgentProvider>>(
      (acc, provider) => {
        acc[provider] = [...DEFAULT_AGENT_SETTINGS.customModelOptionsByProvider[provider]]
        return acc
      },
      { ...DEFAULT_AGENT_SETTINGS.customModelOptionsByProvider },
    ),
  )

  const taskTitleProvider = isValidTaskTitleProvider(value.taskTitleProvider)
    ? value.taskTitleProvider
    : DEFAULT_AGENT_SETTINGS.taskTitleProvider

  const taskTitleModel = normalizeTextValue(value.taskTitleModel)
  const taskTagOptions = normalizeUniqueStringArrayWithFallback(
    value.taskTagOptions,
    DEFAULT_AGENT_SETTINGS.taskTagOptions,
  )
  const taskPromptTemplates = normalizeTaskPromptTemplates(value.taskPromptTemplates)
  const taskPromptTemplatesByWorkspaceId = normalizeTaskPromptTemplatesByWorkspaceId(
    value.taskPromptTemplatesByWorkspaceId,
  )
  const projectRolesByWorkspaceId = normalizeProjectRolesByWorkspaceId(
    value.projectRolesByWorkspaceId,
  )
  const quickCommands = normalizeQuickCommands(value.quickCommands)
  const quickPhrases = normalizeQuickPhrases(value.quickPhrases)
  const agentEnvByProvider = normalizeAgentEnvByProvider(value.agentEnvByProvider)
  const viewportTransition = isValidViewportTransition(value.viewportTransition)
    ? value.viewportTransition
    : DEFAULT_AGENT_SETTINGS.viewportTransition
  const focusNodeOnClick =
    normalizeBoolean(value.focusNodeOnClick) ??
    normalizeBoolean(value.normalizeZoomOnTerminalClick) ??
    DEFAULT_AGENT_SETTINGS.focusNodeOnClick
  const focusNodeTargetZoom = normalizeFocusNodeTargetZoom(
    value.focusNodeTargetZoom,
    DEFAULT_AGENT_SETTINGS.focusNodeTargetZoom,
  )
  const focusNodeUseVisibleCanvasCenter =
    normalizeBoolean(value.focusNodeUseVisibleCanvasCenter) ??
    DEFAULT_AGENT_SETTINGS.focusNodeUseVisibleCanvasCenter
  const disableAppShortcutsWhenTerminalFocused =
    normalizeBoolean(value.disableAppShortcutsWhenTerminalFocused) ??
    DEFAULT_AGENT_SETTINGS.disableAppShortcutsWhenTerminalFocused
  const keybindings = normalizeKeybindingOverrides(value.keybindings)
  const canvasInputMode = isValidCanvasInputMode(value.canvasInputMode)
    ? value.canvasInputMode
    : DEFAULT_AGENT_SETTINGS.canvasInputMode
  const canvasWheelBehavior = isValidCanvasWheelBehavior(value.canvasWheelBehavior)
    ? value.canvasWheelBehavior
    : DEFAULT_AGENT_SETTINGS.canvasWheelBehavior
  const canvasWheelZoomModifier = isValidCanvasWheelZoomModifier(value.canvasWheelZoomModifier)
    ? value.canvasWheelZoomModifier
    : DEFAULT_AGENT_SETTINGS.canvasWheelZoomModifier
  const standardWindowSizeBucket = isValidStandardWindowSizeBucket(value.standardWindowSizeBucket)
    ? value.standardWindowSizeBucket
    : DEFAULT_AGENT_SETTINGS.standardWindowSizeBucket
  const preserveWindowSizesOnArrange =
    normalizeBoolean(value.preserveWindowSizesOnArrange) ??
    DEFAULT_AGENT_SETTINGS.preserveWindowSizesOnArrange
  const nodeExpandBehavior = isValidNodeExpandBehavior(value.nodeExpandBehavior)
    ? value.nodeExpandBehavior
    : DEFAULT_AGENT_SETTINGS.nodeExpandBehavior
  const websiteWindowPolicy = normalizeWebsiteWindowPolicy(
    value.websiteWindowPolicy,
    DEFAULT_AGENT_SETTINGS.websiteWindowPolicy,
  )
  const browserDefaultMode = normalizeBrowserMode(
    value.browserDefaultMode,
    DEFAULT_AGENT_SETTINGS.browserDefaultMode,
  )
  const browserSearchEngine = normalizeBrowserSearchEngineId(
    value.browserSearchEngine,
    DEFAULT_AGENT_SETTINGS.browserSearchEngine,
  )
  const experimentalWebsiteWindowPasteEnabled =
    normalizeBoolean(value.experimentalWebsiteWindowPasteEnabled) ??
    DEFAULT_AGENT_SETTINGS.experimentalWebsiteWindowPasteEnabled
  const experimentalRemoteWorkersEnabled =
    normalizeBoolean(value.experimentalRemoteWorkersEnabled) ??
    DEFAULT_AGENT_SETTINGS.experimentalRemoteWorkersEnabled
  const defaultTerminalWindowScalePercent = normalizeIntegerInRange(
    value.defaultTerminalWindowScalePercent,
    DEFAULT_AGENT_SETTINGS.defaultTerminalWindowScalePercent,
    MIN_DEFAULT_TERMINAL_WINDOW_SCALE_PERCENT,
    MAX_DEFAULT_TERMINAL_WINDOW_SCALE_PERCENT,
  )
  const terminalFontSize = normalizeIntegerInRange(
    value.terminalFontSize,
    DEFAULT_AGENT_SETTINGS.terminalFontSize,
    MIN_TERMINAL_FONT_SIZE,
    MAX_TERMINAL_FONT_SIZE,
  )
  const terminalFontFamily =
    typeof value.terminalFontFamily === 'string' && value.terminalFontFamily.trim().length > 0
      ? value.terminalFontFamily.trim()
      : DEFAULT_AGENT_SETTINGS.terminalFontFamily
  const terminalBackground = isValidTerminalBackgroundMode(value.terminalBackground)
    ? value.terminalBackground
    : DEFAULT_AGENT_SETTINGS.terminalBackground
  const terminalDisplayAutoReferenceEnabled =
    normalizeBoolean(value.terminalDisplayAutoReferenceEnabled) ??
    normalizeBoolean(value.terminalDisplayAutoCalibrationEnabled) ??
    DEFAULT_AGENT_SETTINGS.terminalDisplayAutoReferenceEnabled
  const terminalDisplayCalibrationCompensationEnabled =
    normalizeBoolean(value.terminalDisplayCalibrationCompensationEnabled) ??
    DEFAULT_AGENT_SETTINGS.terminalDisplayCalibrationCompensationEnabled
  const terminalDisplayReference = normalizeTerminalDisplayReference(value.terminalDisplayReference)
  // @compat settings-legacy-fields
  const legacyUiFontScalePercent = normalizeIntegerInRange(
    value.uiFontScalePercent,
    Math.round((DEFAULT_AGENT_SETTINGS.uiFontSize / 16) * 100),
    MIN_LEGACY_UI_FONT_SCALE_PERCENT,
    MAX_LEGACY_UI_FONT_SCALE_PERCENT,
  )
  // @compat settings-legacy-fields
  const fallbackUiFontSize = Math.round((legacyUiFontScalePercent / 100) * 16)
  const uiFontSize = normalizeIntegerInRange(
    value.uiFontSize,
    fallbackUiFontSize,
    MIN_UI_FONT_SIZE,
    MAX_UI_FONT_SIZE,
  )
  const performanceMonitorHeaderButtonEnabled =
    normalizeBoolean(value.performanceMonitorHeaderButtonEnabled) ??
    DEFAULT_AGENT_SETTINGS.performanceMonitorHeaderButtonEnabled
  const githubPullRequestsEnabled =
    normalizeBoolean(value.githubPullRequestsEnabled) ??
    DEFAULT_AGENT_SETTINGS.githubPullRequestsEnabled
  const updateChannel = isValidUpdateChannel(value.updateChannel)
    ? value.updateChannel
    : DEFAULT_AGENT_SETTINGS.updateChannel
  let updatePolicy = isValidUpdatePolicy(value.updatePolicy)
    ? normalizeUpdatePolicyForChannel(value.updatePolicy, updateChannel)
    : DEFAULT_AGENT_SETTINGS.updatePolicy
  updatePolicy = normalizeUpdatePolicyForChannel(updatePolicy, updateChannel)
  const releaseNotesSeenVersion =
    typeof value.releaseNotesSeenVersion === 'string' &&
    value.releaseNotesSeenVersion.trim().length > 0
      ? value.releaseNotesSeenVersion.trim()
      : DEFAULT_AGENT_SETTINGS.releaseNotesSeenVersion
  const hideWorktreeMismatchDropWarning =
    normalizeBoolean(value.hideWorktreeMismatchDropWarning) ??
    DEFAULT_AGENT_SETTINGS.hideWorktreeMismatchDropWarning
  const archiveSpaceDeleteWorktreeByDefault =
    normalizeBoolean(value.archiveSpaceDeleteWorktreeByDefault) ??
    DEFAULT_AGENT_SETTINGS.archiveSpaceDeleteWorktreeByDefault
  const archiveSpaceDeleteBranchByDefault =
    normalizeBoolean(value.archiveSpaceDeleteBranchByDefault) ??
    DEFAULT_AGENT_SETTINGS.archiveSpaceDeleteBranchByDefault

  return {
    language,
    uiTheme,
    disabledPluginIds: normalizeDisabledPluginIds(value.disabledPluginIds),
    pluginContributions: normalizePluginContributions(value.pluginContributions),
    ...pixelEffects,
    isPrimarySidebarCollapsed,
    sidebarCollapsedWorkspaceIds: normalizeSidebarCollapsedIds(value.sidebarCollapsedWorkspaceIds),
    sidebarCollapsedSpaceGroupIds: normalizeSidebarCollapsedIds(
      value.sidebarCollapsedSpaceGroupIds,
    ),
    sidebarView: normalizeSidebarViewSettings(value.sidebarView),
    workspaceSearchPanelWidth,
    defaultProvider,
    agentProviderOrder,
    agentFullAccess,
    agentResidentContext: value.agentResidentContext === 'off' ? 'off' : 'suggest',
    agentControlLevel: normalizeAgentControlLevel(value),
    agentWorkerAccess: normalizeAgentWorkerAccess(value),
    codexReuseRunningAppServer,
    defaultTerminalProfileId:
      defaultTerminalProfileId.length > 0
        ? defaultTerminalProfileId
        : DEFAULT_AGENT_SETTINGS.defaultTerminalProfileId,
    agentExecutablePathOverrideByProvider,
    customModelEnabledByProvider,
    customModelByProvider,
    customModelOptionsByProvider,
    taskTitleProvider,
    taskTitleModel,
    taskTagOptions,
    taskPromptTemplates,
    taskPromptTemplatesByWorkspaceId,
    projectRolesByWorkspaceId,
    quickCommands,
    quickPhrases,
    agentEnvByProvider,
    viewportTransition,
    focusNodeOnClick,
    focusNodeTargetZoom,
    focusNodeUseVisibleCanvasCenter,
    ...normalizeNotificationSettings(value),
    disableAppShortcutsWhenTerminalFocused,
    keybindings,
    canvasInputMode,
    canvasWheelBehavior,
    canvasWheelZoomModifier,
    standardWindowSizeBucket,
    nodeExpandBehavior,
    preserveWindowSizesOnArrange,
    websiteWindowPolicy,
    browserDefaultMode,
    browserSearchEngine,
    experimentalWebsiteWindowPasteEnabled,
    experimentalRemoteWorkersEnabled,
    defaultTerminalWindowScalePercent,
    terminalFontSize,
    terminalFontFamily,
    terminalBackground,
    ...normalizeWindowAppearanceSettings(value),
    terminalDisplayAutoReferenceEnabled,
    terminalDisplayCalibrationCompensationEnabled,
    terminalDisplayReference,
    uiFontSize,
    performanceMonitorHeaderButtonEnabled,
    githubPullRequestsEnabled,
    updatePolicy,
    updateChannel,
    releaseNotesSeenVersion,
    hideWorktreeMismatchDropWarning,
    archiveSpaceDeleteWorktreeByDefault,
    archiveSpaceDeleteBranchByDefault,
  }
}

/** Accepts only the complete canonical settings shape emitted by the settings owner. */
export function isNormalizedAgentSettings(value: unknown): value is AgentSettings {
  return isRecord(value) && areNormalizedSettingsValuesEqual(normalizeAgentSettings(value), value)
}
