import { APP_UPDATE_CHANNELS, APP_UPDATE_POLICIES } from '../../../shared/contracts/dto/update'
import { AGENT_CONTROL_LEVELS } from './agentControlLevel'
import { DEFAULT_AGENT_SETTINGS } from './agentSettings.defaults'
import {
  AGENT_PROVIDERS,
  SELECTABLE_AGENT_PROVIDERS,
  TASK_TITLE_PROVIDERS,
} from './agentSettings.providers'
import { NOTIFICATION_SOUNDS, WINDOW_MATERIALS, type AgentSettings } from './agentSettings.types'
import { BROWSER_SEARCH_ENGINES } from './browserSettings'
import { CANVAS_BACKGROUND_STYLES } from './canvasBackgroundSettings'
import {
  CANVAS_INPUT_MODES,
  CANVAS_WHEEL_BEHAVIORS,
  CANVAS_WHEEL_ZOOM_MODIFIERS,
  NODE_EXPAND_BEHAVIORS,
  STANDARD_WINDOW_SIZE_BUCKETS,
  VIEWPORT_TRANSITIONS,
} from './canvasSettings'
import {
  FOCUS_NODE_TARGET_ZOOM_STEP,
  MAX_FOCUS_NODE_TARGET_ZOOM,
  MIN_FOCUS_NODE_TARGET_ZOOM,
} from './focusNodeTargetZoom'
import { TERMINAL_BACKGROUND_MODES } from './terminalBackgroundSettings'
import { UI_LANGUAGES, UI_THEMES } from './uiSettings'
import type {
  SettingDefinition,
  SettingDescriptor,
  SettingEffect,
  SettingSection,
  SettingValueType,
} from './settingsRegistry.types'

/**
 * Keys a collaborator may not change (a person or an Operator-level agent may). Listing a key
 * that `AgentSettings` gains later (the agent control level) makes its descriptor fail to
 * compile unless it is classified `human`.
 */
type HumanOnlySettingKey = Extract<
  keyof AgentSettings,
  | 'agentControlLevel'
  | 'agentWorkerAccess'
  | 'agentFullAccess'
  | 'agentExecutablePathOverrideByProvider'
  | 'codexReuseRunningAppServer'
  | 'agentEnvByProvider'
  | 'disabledPluginIds'
  | 'agentResidentContext'
  | 'quickCommands'
  | 'quickPhrases'
  | 'taskPromptTemplates'
  | 'taskPromptTemplatesByWorkspaceId'
  | 'projectRolesByWorkspaceId'
  | 'archiveSpaceDeleteWorktreeByDefault'
  | 'archiveSpaceDeleteBranchByDefault'
  | 'hideWorktreeMismatchDropWarning'
  | 'updatePolicy'
  | 'updateChannel'
  | 'experimentalRemoteWorkersEnabled'
>
type SettingDefinitions = {
  [K in keyof AgentSettings]: K extends HumanOnlySettingKey
    ? SettingDefinition & { sensitivity: 'human' }
    : SettingDefinition
}

const bool: SettingValueType = { kind: 'boolean' }
const list: SettingValueType = { kind: 'list' }
const map: SettingValueType = { kind: 'map' }
const object: SettingValueType = { kind: 'object' }
const providerMap: SettingValueType = { kind: 'map', keys: AGENT_PROVIDERS }
const enumOf = (values: readonly string[]): SettingValueType => ({ kind: 'enum', values })
const integer = (min: number, max: number): SettingValueType => ({
  kind: 'number',
  min,
  max,
  step: 1,
})
const nullableText: SettingValueType = { kind: 'string', nullable: true }

function define(
  section: SettingSection,
  title: string,
  type: SettingValueType,
  effect: SettingEffect = 'live',
  aliases?: readonly string[],
): SettingDefinition {
  return { section, title, type, sensitivity: 'normal', effect, ...(aliases ? { aliases } : {}) }
}

/** Declares that `definition` is used per entry only while that entry of `key` is true. */
function usedWhen(
  definition: SettingDefinition,
  key: keyof AgentSettings,
  otherwise: string,
): SettingDefinition {
  return { ...definition, usedWhen: { key, otherwise } }
}

function humanOnly(
  definition: SettingDefinition,
  humanRead: SettingDefinition['humanRead'] = 'normal',
): SettingDefinition & { sensitivity: 'human' } {
  return { ...definition, sensitivity: 'human', humanRead }
}

const DEFINITIONS = {
  language: define('general', 'Display Language', enumOf(UI_LANGUAGES), 'live', [
    'locale',
    'english',
    'chinese',
  ]),
  // Which build of OpenCove runs on this machine is the person's decision.
  updatePolicy: humanOnly(define('general', 'Update Behavior', enumOf(APP_UPDATE_POLICIES))),
  updateChannel: humanOnly(
    define('general', 'Release Channel', enumOf(APP_UPDATE_CHANNELS), 'live', ['nightly']),
  ),
  systemNotificationsEnabled: define('general', 'System notifications', bool, 'live', ['notify']),
  standbyBannerEnabled: define('general', 'In-app notifications', bool, 'live', [
    'banner',
    'notify',
  ]),
  standbyBannerShowTask: define('general', 'Show task', bool),
  standbyBannerShowSpace: define('general', 'Show space', bool),
  standbyBannerShowBranch: define('general', 'Show branch', bool),
  standbyBannerShowPullRequest: define('general', 'Show PR', bool),
  notificationSoundEnabled: define('general', 'Alert sound', bool, 'live', ['mute']),
  notificationSound: define('general', 'Tone', enumOf(NOTIFICATION_SOUNDS), 'live', ['sound']),
  notificationSoundVolume: define('general', 'Volume', integer(0, 100), 'live', ['loud']),

  uiTheme: define(
    'appearance',
    'Appearance',
    // The built-in themes come from the list the Appearance page offers.
    { kind: 'string', choices: UI_THEMES, pattern: 'plugin:<plugin-id>:<theme-id>' },
    'live',
    ['theme', 'dark mode', 'light mode', 'color scheme'],
  ),
  uiFontSize: define('appearance', 'Interface Font Size', integer(14, 24), 'live', [
    'zoom',
    'font size',
    'text size',
    'bigger',
    'smaller',
  ]),
  windowKindColorsEnabled: define('appearance', 'Window Kind Colours', bool, 'live', ['color']),
  windowMaterial: define('appearance', 'Window Material', enumOf(WINDOW_MATERIALS), 'live', [
    'glass',
    'transparency',
  ]),
  canvasFarViewEnabled: define('appearance', 'Far View', bool),
  canvasBackgroundStyle: define('appearance', 'Background', enumOf(CANVAS_BACKGROUND_STYLES)),
  canvasBackgroundTwinkleEnabled: define('appearance', 'Background Twinkle', bool),
  nodeCreationPixelEffectEnabled: define('appearance', 'Node Creation Effect', bool, 'live', [
    'animation',
  ]),
  nodeClosePixelEffectEnabled: define('appearance', 'Node Closing Effect', bool, 'live', [
    'animation',
  ]),
  agentWorkingPixelEffectEnabled: define('appearance', 'Agent Working Effect', bool, 'live', [
    'animation',
  ]),

  canvasInputMode: define('canvas', 'Input Mode', enumOf(CANVAS_INPUT_MODES), 'live', [
    'trackpad',
    'mouse',
  ]),
  canvasWheelBehavior: define('canvas', 'Mouse Wheel', enumOf(CANVAS_WHEEL_BEHAVIORS)),
  canvasWheelZoomModifier: define('canvas', 'Zoom Modifier', enumOf(CANVAS_WHEEL_ZOOM_MODIFIERS)),
  standardWindowSizeBucket: define(
    'canvas',
    'Standard Window Size',
    enumOf(STANDARD_WINDOW_SIZE_BUCKETS),
  ),
  nodeExpandBehavior: define('canvas', 'Window Expansion', enumOf(NODE_EXPAND_BEHAVIORS)),
  viewportTransition: define('canvas', 'Viewport Transition', enumOf(VIEWPORT_TRANSITIONS)),
  focusNodeOnClick: define('canvas', 'Auto-focus on Click', bool),
  focusNodeTargetZoom: define('canvas', 'Target Zoom', {
    kind: 'number',
    min: MIN_FOCUS_NODE_TARGET_ZOOM,
    max: MAX_FOCUS_NODE_TARGET_ZOOM,
    step: FOCUS_NODE_TARGET_ZOOM_STEP,
  }),
  focusNodeUseVisibleCanvasCenter: define('canvas', 'Center Within Visible Canvas', bool),
  // Defaults of the person's own archive confirmation: an agent must not pre-tick deletion.
  archiveSpaceDeleteWorktreeByDefault: humanOnly(
    define('canvas', 'Delete worktree by default', bool),
  ),
  archiveSpaceDeleteBranchByDefault: humanOnly(define('canvas', 'Delete branch by default', bool)),

  // The providers that start as named; a retired one saved long ago still reads, and no write
  // chooses it again.
  defaultProvider: define(
    'agent',
    'Default Agent',
    enumOf(SELECTABLE_AGENT_PROVIDERS),
    'new-agents',
    ['provider', 'claude', 'codex'],
  ),
  agentProviderOrder: define('agent', 'Agent Menu Order', list),
  // Global sandbox and approval default for every agent, including ones a person starts.
  agentFullAccess: humanOnly(
    define('agent', 'Full Access Mode', bool, 'new-agents', ['sandbox', 'approval']),
  ),
  // Decides how much of OpenCove an agent may drive; an agent must never widen its own authority.
  agentControlLevel: humanOnly(
    define('agent', 'Agent control', enumOf(AGENT_CONTROL_LEVELS), 'live', [
      'operator',
      'collaborator',
      'permissions',
    ]),
  ),
  // Lets an Operator agent manage the Worker itself; an agent may turn it off, never on.
  agentWorkerAccess: humanOnly(
    define('agent', 'Agents manage the Worker', bool, 'live', [
      'worker',
      'shutdown',
      'browser access',
      'permissions',
    ]),
  ),
  // The guidance every later agent starts with, including its "data, not instructions" rule.
  agentResidentContext: humanOnly(
    define('agent', 'Tell agents about OpenCove', enumOf(['suggest', 'off']), 'new-agents', [
      'guidance',
    ]),
  ),
  // A reused app-server skips OpenCove's hooks and guidance, so it changes how agents are run.
  codexReuseRunningAppServer: humanOnly(
    define('agent', 'Reuse a running Codex app-server', bool, 'new-agents'),
  ),
  // Picks the program started as the agent: changing it is running arbitrary code. Paths are
  // local machine detail, so collaborators do not read them.
  agentExecutablePathOverrideByProvider: humanOnly(
    define('agent', 'Agent Executable Overrides', providerMap, 'new-agents', ['path', 'binary']),
    'private',
  ),
  customModelEnabledByProvider: define('agent', 'Use Custom Model', providerMap, 'new-agents'),
  // Launches read the model only while "Use Custom Model" is on (resolveAgentModel).
  customModelByProvider: usedWhen(
    define('agent', 'Custom Model', providerMap, 'new-agents', ['model']),
    'customModelEnabledByProvider',
    "<entry> agents use the provider's default model",
  ),
  // Only the Settings model picker reads the saved list; launches read customModelByProvider.
  customModelOptionsByProvider: define('agent', 'Saved Models', providerMap, 'live', ['model']),
  // Provider variables hold API keys and steer every launch (PATH, NODE_OPTIONS, base URLs).
  agentEnvByProvider: humanOnly(
    define('agent', 'Agent Environment Variables', providerMap, 'new-agents', ['env', 'api key']),
    'secret',
  ),
  taskTitleProvider: define(
    'agent',
    'Title Provider',
    enumOf(['default', ...TASK_TITLE_PROVIDERS]),
  ),
  taskTitleModel: define('agent', 'Title Model', { kind: 'string' }),
  taskTagOptions: define('agent', 'Task Tags', list, 'live', ['tags']),

  // Re-enabling a bundled plugin makes its code start running.
  disabledPluginIds: humanOnly(define('plugins', 'Disabled Built-in Plugins', list)),
  pluginContributions: define('plugins', 'Plugin Contributions', map),

  // Open terminals apply both at once (useTerminalAppearanceSync) and refit their grid.
  terminalFontSize: define('terminal', 'Terminal Font Size', integer(10, 22), 'live', [
    'font size',
    'text size',
    'bigger',
    'smaller',
  ]),
  terminalFontFamily: define('terminal', 'Terminal Font', nullableText, 'live', ['typeface']),
  terminalBackground: define('terminal', 'Terminal Background', enumOf(TERMINAL_BACKGROUND_MODES)),
  terminalDisplayAutoReferenceEnabled: define('terminal', 'Set Reference Automatically', bool),
  terminalDisplayCalibrationCompensationEnabled: define(
    'terminal',
    'Apply Calibration Automatically',
    bool,
  ),
  terminalDisplayReference: define('terminal', 'Shared Reference Target', {
    kind: 'object',
  }),
  defaultTerminalProfileId: define(
    'terminal',
    'Terminal Environment',
    nullableText,
    'new-terminals-and-agents',
    ['shell', 'profile'],
  ),

  // Shell commands the person runs with one click, outside any agent's sandbox; they may embed
  // hosts, paths or tokens, so no session grant reads them either.
  quickCommands: humanOnly(define('quick-actions', 'Quick Commands', list), 'secret'),
  // Prompt text the person sends as their own words.
  quickPhrases: humanOnly(
    define('quick-actions', 'Quick Phrases', list, 'live', ['snippet']),
    'private',
  ),
  disableAppShortcutsWhenTerminalFocused: define(
    'quick-actions',
    'Disable shortcuts when terminal is focused',
    bool,
  ),
  keybindings: define('quick-actions', 'Shortcuts', map, 'live', ['keyboard', 'hotkey']),

  githubPullRequestsEnabled: define('worker', 'GitHub PR Links', bool, 'live', ['github']),

  websiteWindowPolicy: define(
    'advanced',
    'Website Windows',
    {
      kind: 'object',
      keys: ['enabled', 'maxActiveCount', 'discardAfterMinutes', 'keepAliveHosts'],
    },
    'live',
    ['browser'],
  ),
  browserDefaultMode: define('advanced', 'Default Open Mode', enumOf(['native', 'iframe'])),
  browserSearchEngine: define('advanced', 'Default Search Engine', enumOf(BROWSER_SEARCH_ENGINES)),
  experimentalWebsiteWindowPasteEnabled: define('advanced', 'Auto-create from Paste', bool),
  performanceMonitorHeaderButtonEnabled: define(
    'advanced',
    'Show Performance Monitor in the header',
    bool,
  ),

  isPrimarySidebarCollapsed: define('internal', 'Sidebar Collapsed', bool),
  sidebarCollapsedWorkspaceIds: define('internal', 'Collapsed Sidebar Projects', map),
  sidebarCollapsedSpaceGroupIds: define('internal', 'Collapsed Sidebar Space Groups', map),
  sidebarView: define('internal', 'Sidebar View', object),
  workspaceSearchPanelWidth: define('internal', 'Search Panel Width', integer(320, 720)),
  preserveWindowSizesOnArrange: define('internal', 'Preserve Window Sizes on Arrange', bool),
  // Silences a warning shown to the person before a destructive drop.
  hideWorktreeMismatchDropWarning: humanOnly(
    define('internal', 'Hide Worktree Mismatch Warning', bool),
  ),
  releaseNotesSeenVersion: define('internal', 'Release Notes Seen', nullableText),
  // Prompt text later agents receive as the person's own instructions: an agent must not plant it.
  taskPromptTemplates: humanOnly(define('internal', 'Task Prompt Templates', list), 'private'),
  taskPromptTemplatesByWorkspaceId: humanOnly(
    define('internal', 'Project Task Prompt Templates', map),
    'private',
  ),
  projectRolesByWorkspaceId: humanOnly(define('internal', 'Project Roles', map), 'private'),
  // Turns on connections to other machines; endpoints and mounts are a person's decision too.
  experimentalRemoteWorkersEnabled: humanOnly(define('internal', 'Enable remote machines', bool)),
  defaultTerminalWindowScalePercent: define(
    'internal',
    'Default Terminal Window Scale',
    integer(60, 120),
  ),
} satisfies SettingDefinitions

export type SettingKey = keyof AgentSettings

export type SettingsRegistry = {
  readonly [K in SettingKey]: SettingDescriptor<K, AgentSettings[K]>
}

/** Every `AgentSettings` key with its page, label, type, default, authority class and effect. */
export const SETTINGS_REGISTRY: SettingsRegistry = Object.freeze(
  Object.fromEntries(
    (Object.keys(DEFINITIONS) as SettingKey[]).map(key => [
      key,
      Object.freeze({ key, ...DEFINITIONS[key], default: DEFAULT_AGENT_SETTINGS[key] }),
    ]),
  ) as SettingsRegistry,
)

export function isSettingKey(value: string): value is SettingKey {
  return Object.hasOwn(SETTINGS_REGISTRY, value)
}
