import { APP_UPDATE_CHANNELS, APP_UPDATE_POLICIES } from '../../../shared/contracts/dto'
import { AGENT_CONTROL_LEVELS } from './agentControlLevel'
import { DEFAULT_AGENT_SETTINGS } from './agentSettings.defaults'
import { AGENT_PROVIDERS, TASK_TITLE_PROVIDERS } from './agentSettings.providers'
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
import { UI_LANGUAGES } from './uiSettings'
import type {
  SettingDefinition,
  SettingDescriptor,
  SettingEffect,
  SettingSection,
  SettingValueType,
} from './settingsRegistry.types'

/**
 * Keys only a person may change. Listing a key that `AgentSettings` gains later (the agent
 * control level) makes its descriptor fail to compile unless it is classified `human`.
 */
type HumanOnlySettingKey = Extract<
  keyof AgentSettings,
  | 'agentControlLevel'
  | 'agentFullAccess'
  | 'agentExecutablePathOverrideByProvider'
  | 'codexReuseRunningAppServer'
  | 'agentEnvByProvider'
  | 'disabledPluginIds'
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

function privateContent(definition: SettingDefinition): SettingDefinition {
  return { ...definition, sensitivity: 'private' }
}

function humanOnly(
  definition: SettingDefinition,
  humanRead: SettingDefinition['humanRead'] = 'normal',
): SettingDefinition & { sensitivity: 'human' } {
  return { ...definition, sensitivity: 'human', humanRead }
}

const DEFINITIONS = {
  language: define('general', 'Display Language', enumOf(UI_LANGUAGES), 'live', ['locale']),
  updatePolicy: define('general', 'Update Behavior', enumOf(APP_UPDATE_POLICIES)),
  updateChannel: define('general', 'Release Channel', enumOf(APP_UPDATE_CHANNELS), 'live', [
    'nightly',
  ]),
  systemNotificationsEnabled: define('general', 'System notifications', bool),
  standbyBannerEnabled: define('general', 'In-app notifications', bool, 'live', ['banner']),
  standbyBannerShowTask: define('general', 'Show task', bool),
  standbyBannerShowSpace: define('general', 'Show space', bool),
  standbyBannerShowBranch: define('general', 'Show branch', bool),
  standbyBannerShowPullRequest: define('general', 'Show PR', bool),
  notificationSoundEnabled: define('general', 'Alert sound', bool),
  notificationSound: define('general', 'Tone', enumOf(NOTIFICATION_SOUNDS), 'live', ['sound']),
  notificationSoundVolume: define('general', 'Volume', integer(0, 100)),

  uiTheme: define(
    'appearance',
    'Appearance',
    { kind: 'string', hint: 'dark, light, system or plugin:<plugin-id>:<theme-id>' },
    'live',
    ['theme', 'dark mode'],
  ),
  uiFontSize: define('appearance', 'Interface Font Size', integer(14, 24), 'live', ['zoom']),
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
  archiveSpaceDeleteWorktreeByDefault: define('canvas', 'Delete worktree by default', bool),
  archiveSpaceDeleteBranchByDefault: define('canvas', 'Delete branch by default', bool),

  defaultProvider: define('agent', 'Default Agent', enumOf(AGENT_PROVIDERS), 'next-launch', [
    'provider',
  ]),
  agentProviderOrder: define('agent', 'Agent Menu Order', list),
  // Global sandbox and approval default for every agent, including ones a person starts.
  agentFullAccess: humanOnly(
    define('agent', 'Full Access Mode', bool, 'next-launch', ['sandbox', 'approval']),
  ),
  // Decides how much of OpenCove an agent may drive; an agent must never widen its own authority.
  agentControlLevel: humanOnly(
    define('agent', 'Agent control', enumOf(AGENT_CONTROL_LEVELS), 'live', [
      'operator',
      'collaborator',
      'permissions',
    ]),
  ),
  agentResidentContext: define(
    'agent',
    'Tell agents about OpenCove',
    enumOf(['suggest', 'off']),
    'next-launch',
    ['guidance'],
  ),
  // A reused app-server skips OpenCove's hooks and guidance, so it changes how agents are run.
  codexReuseRunningAppServer: humanOnly(
    define('agent', 'Reuse a running Codex app-server', bool, 'next-launch'),
  ),
  // Picks the program started as the agent: changing it is running arbitrary code. Paths are
  // local machine detail, so collaborators do not read them.
  agentExecutablePathOverrideByProvider: humanOnly(
    define('agent', 'Agent Executable Overrides', providerMap, 'next-launch', ['path', 'binary']),
    'private',
  ),
  customModelEnabledByProvider: define('agent', 'Use Custom Model', providerMap, 'next-launch'),
  customModelByProvider: define('agent', 'Custom Model', providerMap, 'next-launch', ['model']),
  customModelOptionsByProvider: define('agent', 'Saved Models', providerMap, 'next-launch'),
  // Provider variables hold API keys and steer every launch (PATH, NODE_OPTIONS, base URLs).
  agentEnvByProvider: humanOnly(
    define('agent', 'Agent Environment Variables', providerMap, 'next-launch', ['env', 'api key']),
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

  terminalFontSize: define('terminal', 'Terminal Font Size', integer(10, 22), 'next-launch'),
  terminalFontFamily: define('terminal', 'Terminal Font', nullableText, 'next-launch', ['font']),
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
    'next-launch',
    ['shell', 'profile'],
  ),

  // Shell commands and prompt text the person wrote; they may embed hosts, paths or tokens.
  quickCommands: privateContent(define('quick-actions', 'Quick Commands', list)),
  // Prompt text the person wrote.
  quickPhrases: privateContent(define('quick-actions', 'Quick Phrases', list, 'live', ['snippet'])),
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
  hideWorktreeMismatchDropWarning: define('internal', 'Hide Worktree Mismatch Warning', bool),
  releaseNotesSeenVersion: define('internal', 'Release Notes Seen', nullableText),
  // Prompt text the person wrote.
  taskPromptTemplates: privateContent(define('internal', 'Task Prompt Templates', list)),
  // Prompt text the person wrote, per project.
  taskPromptTemplatesByWorkspaceId: privateContent(
    define('internal', 'Project Task Prompt Templates', map),
  ),
  // Role prompts the person wrote, per project.
  projectRolesByWorkspaceId: privateContent(define('internal', 'Project Roles', map)),
  experimentalRemoteWorkersEnabled: define('internal', 'Enable remote machines', bool),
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
