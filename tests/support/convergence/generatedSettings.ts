import { DEFAULT_AGENT_SETTINGS, type AgentSettings } from '@contexts/settings/domain/agentSettings'

const EVERY_CONTRIBUTION = { actionBar: true, contextMenu: false, sidebar: true }
const CHORD = { code: 'KeyK', altKey: false, ctrlKey: true, metaKey: false, shiftKey: true }
const template = (id: string) => ({
  id,
  name: `Template ${id}`,
  content: 'Fix it',
  updatedAt: '2026-11-01T00:00:00.000Z',
})

/** Settings in which every list and record holds something, all of it already in its normal form. */
export const COMPLETE_AGENT_SETTINGS: AgentSettings = {
  ...DEFAULT_AGENT_SETTINGS,
  disabledPluginIds: ['board'],
  pluginContributions: { board: EVERY_CONTRIBUTION },
  sidebarCollapsedWorkspaceIds: { project: true },
  sidebarCollapsedSpaceGroupIds: { space: true },
  sidebarView: {
    ...DEFAULT_AGENT_SETTINGS.sidebarView,
    hiddenSpaceIds: { 'project:space': true },
    hiddenAgentIds: { 'project:agent': true },
    pinnedAgentIds: { 'project:pinned': true },
  },
  defaultTerminalProfileId: 'shell',
  agentExecutablePathOverrideByProvider: {
    ...DEFAULT_AGENT_SETTINGS.agentExecutablePathOverrideByProvider,
    codex: '/bin/codex',
  },
  customModelByProvider: { ...DEFAULT_AGENT_SETTINGS.customModelByProvider, codex: 'large' },
  customModelOptionsByProvider: {
    'claude-code': ['large'],
    codex: ['large', 'small'],
    opencode: ['large'],
    pi: ['large'],
    kimi: ['large'],
    antigravity: ['large'],
  },
  taskTitleModel: 'small',
  taskPromptTemplates: [template('shared')],
  taskPromptTemplatesByWorkspaceId: { project: [template('own')] },
  projectRolesByWorkspaceId: {
    project: [
      {
        id: 'reviewer',
        name: 'Reviewer',
        description: 'Reads',
        promptTemplate: 'Review it',
        inputHint: 'A branch',
        outputFormat: 'A list',
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-02T00:00:00.000Z',
      },
    ],
  },
  quickCommands: [
    { id: 'test', title: 'Test', kind: 'terminal', command: 'test', enabled: true, pinned: true },
    {
      id: 'docs',
      title: 'Docs',
      kind: 'url',
      url: 'https://example.com',
      enabled: false,
      pinned: false,
    },
  ],
  quickPhrases: [{ id: 'phrase', title: 'Phrase', content: 'Go on', enabled: true }],
  agentEnvByProvider: {
    'claude-code': [{ id: 'row', key: 'LEVEL', value: 'high', enabled: true }],
    codex: [{ id: 'row', key: 'LEVEL', value: 'low', enabled: false }],
    opencode: [{ id: 'row', key: 'LEVEL', value: 'low', enabled: true }],
    pi: [{ id: 'row', key: 'LEVEL', value: 'low', enabled: true }],
    kimi: [{ id: 'row', key: 'LEVEL', value: 'low', enabled: true }],
    antigravity: [{ id: 'row', key: 'LEVEL', value: 'low', enabled: true }],
  },
  keybindings: { 'commandCenter.toggle': CHORD, 'app.openSettings': null },
  websiteWindowPolicy: {
    ...DEFAULT_AGENT_SETTINGS.websiteWindowPolicy,
    keepAliveHosts: ['example.com'],
  },
  terminalFontFamily: 'Mono',
  terminalDisplayReference: {
    version: 1,
    measurement: {
      fontSize: 13,
      fontFamily: 'Mono',
      lineHeight: 1,
      letterSpacing: 0,
      cols: 80,
      rows: 24,
      cssCellWidth: 8,
      cssCellHeight: 16,
      effectiveDpr: 2,
      windowDevicePixelRatio: 2,
      visualViewportScale: 1,
      runtime: 'desktop',
      measuredAt: '2026-11-01T00:00:00.000Z',
    },
    capture: { algorithmVersion: 1, rendererKind: 'dom' },
  },
  releaseNotesSeenVersion: '1.0.0',
}

/** These decide whether the record around them is read at all, so rewriting them would hide its texts. */
const DISCRIMINATORS = new Set(['kind', 'key'])

/** The value with every text in it rewritten. */
export function rewriteTexts(value: unknown, rewrite: (text: string) => string): unknown {
  if (typeof value === 'string') {
    return rewrite(value)
  }
  if (Array.isArray(value)) {
    return value.map(entry => rewriteTexts(entry, rewrite))
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        key,
        DISCRIMINATORS.has(key) ? entry : rewriteTexts(entry, rewrite),
      ]),
    )
  }
  return value
}

/** Longer than `limit`, with a blank on every other place, so that a cut can leave one at the end. */
export const lengthen = (text: string, limit: number): string =>
  `${text}${' w'.repeat(Math.ceil(limit / 2))}`

/** What a stored document may hold as settings; the first one is the complete form. */
export const SETTINGS_VARIANTS: readonly unknown[] = [
  COMPLETE_AGENT_SETTINGS,
  rewriteTexts(COMPLETE_AGENT_SETTINGS, text => ` ${text} `),
  rewriteTexts(COMPLETE_AGENT_SETTINGS, text => lengthen(text, 100)),
  rewriteTexts(COMPLETE_AGENT_SETTINGS, text => lengthen(`${text}x`, 100)),
  DEFAULT_AGENT_SETTINGS,
  {},
]
