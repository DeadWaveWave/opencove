import { describe, expect, it } from 'vitest'
import {
  AGENT_PROVIDERS,
  DEFAULT_AGENT_SETTINGS,
  SELECTABLE_AGENT_PROVIDERS,
  isNormalizedAgentSettings,
  isValidProvider,
  mergeSelectableAgentProviderOrder,
  normalizeAgentSettings,
  normalizeSelectableAgentProviderOrder,
  resolveSelectableAgentProvider,
} from '../../../src/contexts/settings/domain/agentSettings'

describe('agent provider selection compatibility', () => {
  it('keeps the full provider domain while excluding compatibility-only providers from selection', () => {
    expect(AGENT_PROVIDERS).toContain('gemini')
    expect(AGENT_PROVIDERS).toEqual(expect.arrayContaining(['pi', 'kimi']))
    expect(SELECTABLE_AGENT_PROVIDERS).not.toContain('gemini')
    // pi and kimi are user-selectable. They ship without an agent hook, so their run state is
    // resolved from session files; the arbiter reports hookHealth 'not_applicable' rather than
    // 'degraded' for them, which is why exposing them does not surface a permanent warning.
    expect(SELECTABLE_AGENT_PROVIDERS).toContain('pi')
    expect(SELECTABLE_AGENT_PROVIDERS).toContain('kimi')
    expect(isValidProvider('gemini')).toBe(true)
    expect(resolveSelectableAgentProvider('gemini')).toBe(SELECTABLE_AGENT_PROVIDERS[0])
  })

  it('aligns selectable order with the default fallback while preserving compatibility data', () => {
    const settings = normalizeAgentSettings({
      defaultProvider: 'gemini',
      agentProviderOrder: ['gemini', 'codex'],
    })

    expect(settings.defaultProvider).toBe('gemini')
    expect(settings.agentProviderOrder).toEqual([
      'gemini',
      'claude-code',
      'codex',
      'opencode',
      'pi',
      'kimi',
      'antigravity',
    ])
    expect(normalizeSelectableAgentProviderOrder(settings.agentProviderOrder)).toEqual([
      'claude-code',
      'codex',
      'opencode',
      'pi',
      'kimi',
      'antigravity',
    ])
    expect(
      mergeSelectableAgentProviderOrder(settings.agentProviderOrder, [
        'opencode',
        'claude-code',
        'codex',
      ]),
    ).toEqual(['gemini', 'opencode', 'claude-code', 'codex', 'pi', 'kimi', 'antigravity'])
    expect(settings.defaultProvider).toBe('gemini')
    expect(settings.agentProviderOrder[0]).toBe('gemini')
  })

  it('drops persisted provider ids that no longer exist without crashing', () => {
    expect(
      normalizeAgentSettings({
        defaultProvider: 'removed-provider',
        agentProviderOrder: ['removed-provider', 'kimi', 'codex'],
      }),
    ).toMatchObject({
      defaultProvider: DEFAULT_AGENT_SETTINGS.defaultProvider,
      agentProviderOrder: [
        'codex',
        'kimi',
        'claude-code',
        'opencode',
        'gemini',
        'pi',
        'antigravity',
      ],
    })
  })
})

describe('normalized Agent settings boundary', () => {
  it('accepts only the complete canonical settings shape', () => {
    expect(isNormalizedAgentSettings(DEFAULT_AGENT_SETTINGS)).toBe(true)
    expect(isNormalizedAgentSettings({ ...DEFAULT_AGENT_SETTINGS, language: 'invalid' })).toBe(
      false,
    )

    const missingRequiredField = { ...DEFAULT_AGENT_SETTINGS } as Record<string, unknown>
    delete missingRequiredField.language
    expect(isNormalizedAgentSettings(missingRequiredField)).toBe(false)
    expect(isNormalizedAgentSettings({ ...DEFAULT_AGENT_SETTINGS, unknownSetting: true })).toBe(
      false,
    )
  })
})

describe('normalizeAgentSettings', () => {
  it('provides defaults for quick menu fields', () => {
    expect(DEFAULT_AGENT_SETTINGS.quickCommands).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.quickPhrases).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.agentEnvByProvider.codex).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.agentEnvByProvider['claude-code']).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.agentEnvByProvider.opencode).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.agentEnvByProvider.gemini).toEqual([])
    expect(DEFAULT_AGENT_SETTINGS.agentExecutablePathOverrideByProvider).toEqual({
      'claude-code': '',
      codex: '',
      opencode: '',
      gemini: '',
      pi: '',
      kimi: '',
      antigravity: '',
    })
  })

  it('keeps the default terminal profile unset by default', () => {
    expect(DEFAULT_AGENT_SETTINGS.defaultTerminalProfileId).toBeNull()
    expect(normalizeAgentSettings({}).defaultTerminalProfileId).toBeNull()
  })

  it('keeps the header performance monitor opt-in by default', () => {
    expect(DEFAULT_AGENT_SETTINGS.performanceMonitorHeaderButtonEnabled).toBe(false)
    expect(normalizeAgentSettings({}).performanceMonitorHeaderButtonEnabled).toBe(false)
    expect(
      normalizeAgentSettings({
        performanceMonitorHeaderButtonEnabled: true,
      }).performanceMonitorHeaderButtonEnabled,
    ).toBe(true)
  })

  it('defaults and normalizes terminal display reference and compensation toggles', () => {
    expect(DEFAULT_AGENT_SETTINGS.terminalDisplayAutoReferenceEnabled).toBe(true)
    expect(DEFAULT_AGENT_SETTINGS.terminalDisplayCalibrationCompensationEnabled).toBe(true)
    expect(normalizeAgentSettings({}).terminalDisplayAutoReferenceEnabled).toBe(true)
    expect(normalizeAgentSettings({}).terminalDisplayCalibrationCompensationEnabled).toBe(true)
    expect(
      normalizeAgentSettings({
        terminalDisplayAutoReferenceEnabled: false,
        terminalDisplayCalibrationCompensationEnabled: false,
      }),
    ).toMatchObject({
      terminalDisplayAutoReferenceEnabled: false,
      terminalDisplayCalibrationCompensationEnabled: false,
    })
    expect(
      normalizeAgentSettings({
        terminalDisplayAutoReferenceEnabled: 'off',
        terminalDisplayCalibrationCompensationEnabled: 'off',
      }),
    ).toMatchObject({
      terminalDisplayAutoReferenceEnabled: true,
      terminalDisplayCalibrationCompensationEnabled: true,
    })
  })

  it('keeps compatibility with the temporary terminal display auto-calibration field', () => {
    expect(
      normalizeAgentSettings({
        terminalDisplayAutoCalibrationEnabled: false,
      }).terminalDisplayAutoReferenceEnabled,
    ).toBe(false)
  })

  it('restores a persisted terminal profile id when it is present', () => {
    const settings = normalizeAgentSettings({
      defaultTerminalProfileId: 'wsl:Ubuntu',
    })

    expect(settings.defaultTerminalProfileId).toBe('wsl:Ubuntu')
  })

  it('falls back to automatic terminal profile selection for invalid values', () => {
    const settings = normalizeAgentSettings({
      defaultTerminalProfileId: 123,
    })

    expect(settings.defaultTerminalProfileId).toBeNull()
  })

  it('normalizes the standard window size bucket', () => {
    expect(
      normalizeAgentSettings({ standardWindowSizeBucket: 'large' }).standardWindowSizeBucket,
    ).toBe('large')
    expect(
      normalizeAgentSettings({ standardWindowSizeBucket: 'invalid' }).standardWindowSizeBucket,
    ).toBe(DEFAULT_AGENT_SETTINGS.standardWindowSizeBucket)
  })

  it('defaults and normalizes the arrange window-size preference', () => {
    expect(DEFAULT_AGENT_SETTINGS.preserveWindowSizesOnArrange).toBe(false)
    expect(normalizeAgentSettings({}).preserveWindowSizesOnArrange).toBe(false)
    expect(
      normalizeAgentSettings({ preserveWindowSizesOnArrange: true }).preserveWindowSizesOnArrange,
    ).toBe(true)
    expect(
      normalizeAgentSettings({ preserveWindowSizesOnArrange: 'true' }).preserveWindowSizesOnArrange,
    ).toBe(false)
  })

  it('defaults and normalizes browser runtime settings', () => {
    expect(DEFAULT_AGENT_SETTINGS.browserDefaultMode).toBe('native')
    expect(DEFAULT_AGENT_SETTINGS.browserSearchEngine).toBe('google')
    expect(normalizeAgentSettings({}).browserDefaultMode).toBe('native')
    expect(normalizeAgentSettings({}).browserSearchEngine).toBe('google')

    expect(
      normalizeAgentSettings({
        browserDefaultMode: 'iframe',
        browserSearchEngine: 'duckduckgo',
      }),
    ).toMatchObject({
      browserDefaultMode: 'iframe',
      browserSearchEngine: 'duckduckgo',
    })

    expect(
      normalizeAgentSettings({
        browserDefaultMode: 'invalid',
        browserSearchEngine: 'invalid',
      }),
    ).toMatchObject({
      browserDefaultMode: 'native',
      browserSearchEngine: 'google',
    })
  })

  it('defaults and normalizes the visible-canvas focus centering toggle', () => {
    expect(DEFAULT_AGENT_SETTINGS.focusNodeUseVisibleCanvasCenter).toBe(true)
    expect(normalizeAgentSettings({}).focusNodeUseVisibleCanvasCenter).toBe(true)
    expect(
      normalizeAgentSettings({
        focusNodeUseVisibleCanvasCenter: false,
      }).focusNodeUseVisibleCanvasCenter,
    ).toBe(false)
  })

  it('defaults and normalizes archive Space destructive action toggles', () => {
    expect(DEFAULT_AGENT_SETTINGS.archiveSpaceDeleteWorktreeByDefault).toBe(true)
    expect(DEFAULT_AGENT_SETTINGS.archiveSpaceDeleteBranchByDefault).toBe(false)
    expect(normalizeAgentSettings({}).archiveSpaceDeleteWorktreeByDefault).toBe(true)
    expect(normalizeAgentSettings({}).archiveSpaceDeleteBranchByDefault).toBe(false)

    const settings = normalizeAgentSettings({
      archiveSpaceDeleteWorktreeByDefault: false,
      archiveSpaceDeleteBranchByDefault: true,
    })

    expect(settings.archiveSpaceDeleteWorktreeByDefault).toBe(false)
    expect(settings.archiveSpaceDeleteBranchByDefault).toBe(true)
  })

  it('normalizes quick commands', () => {
    const settings = normalizeAgentSettings({
      quickCommands: [
        {
          id: 'cmd-1',
          title: 'Build',
          kind: 'terminal',
          command: 'pnpm build',
          enabled: false,
          pinned: true,
        },
        {
          id: 'cmd-2',
          title: 'Docs',
          kind: 'url',
          url: 'https://example.com',
        },
        {
          id: 'cmd-2',
          title: 'Duplicate',
          kind: 'terminal',
          command: 'echo hi',
        },
        {
          id: 'cmd-3',
          title: '',
          kind: 'terminal',
          command: 'echo hi',
        },
      ],
    })

    expect(settings.quickCommands).toEqual([
      {
        id: 'cmd-1',
        title: 'Build',
        kind: 'terminal',
        command: 'pnpm build',
        enabled: false,
        pinned: true,
      },
      {
        id: 'cmd-2',
        title: 'Docs',
        kind: 'url',
        url: 'https://example.com',
        enabled: true,
        pinned: false,
      },
    ])
  })

  it('normalizes quick phrases', () => {
    const settings = normalizeAgentSettings({
      quickPhrases: [
        {
          id: 'phrase-1',
          title: 'Greeting',
          content: 'Hello',
          enabled: false,
        },
        {
          id: '',
          title: 'Invalid',
          content: 'Ignored',
        },
      ],
    })

    expect(settings.quickPhrases).toEqual([
      {
        id: 'phrase-1',
        title: 'Greeting',
        content: 'Hello',
        enabled: false,
      },
    ])
  })

  it('normalizes agent env by provider', () => {
    const settings = normalizeAgentSettings({
      agentEnvByProvider: {
        codex: [
          { id: 'row-1', key: 'FOO', value: 'bar', enabled: true },
          { id: 'row-2', key: 'INVALID KEY', value: 'ignored', enabled: true },
        ],
        gemini: 'invalid',
      },
    })

    expect(settings.agentEnvByProvider.codex).toEqual([
      { id: 'row-1', key: 'FOO', value: 'bar', enabled: true },
    ])
    expect(settings.agentEnvByProvider.gemini).toEqual([])
  })

  it('normalizes executable path overrides by provider', () => {
    const settings = normalizeAgentSettings({
      agentExecutablePathOverrideByProvider: {
        codex: '  /opt/tools/codex  ',
        opencode: 123,
      },
    })

    expect(settings.agentExecutablePathOverrideByProvider).toEqual({
      'claude-code': '',
      codex: '/opt/tools/codex',
      opencode: '',
      gemini: '',
      pi: '',
      kimi: '',
      antigravity: '',
    })
  })

  it('defaults remote connections on while preserving the ignored legacy preference', () => {
    expect(DEFAULT_AGENT_SETTINGS.experimentalRemoteWorkersEnabled).toBe(true)
    expect(normalizeAgentSettings({}).experimentalRemoteWorkersEnabled).toBe(true)
    expect(
      normalizeAgentSettings({ experimentalRemoteWorkersEnabled: true })
        .experimentalRemoteWorkersEnabled,
    ).toBe(true)
    expect(
      normalizeAgentSettings({ experimentalRemoteWorkersEnabled: false })
        .experimentalRemoteWorkersEnabled,
    ).toBe(false)
  })

  it('normalizes project roles by workspace and drops duplicate names', () => {
    const settings = normalizeAgentSettings({
      projectRolesByWorkspaceId: {
        ' workspace-1 ': [
          {
            id: 'role-pm',
            name: ' Product Manager ',
            description: 'Owns requirements',
            promptTemplate: 'Write product requirements.',
            inputHint: 'Brief idea',
            outputFormat: 'PRD',
            createdAt: '2026-05-10T00:00:00.000Z',
            updatedAt: '2026-05-10T00:00:00.000Z',
          },
          {
            id: 'role-duplicate',
            name: 'product manager',
            promptTemplate: 'Ignored duplicate',
          },
          {
            id: 'role-invalid',
            name: 'Invalid',
            promptTemplate: '',
          },
        ],
        'workspace-empty': [],
      },
    })

    expect(settings.projectRolesByWorkspaceId).toEqual({
      'workspace-1': [
        {
          id: 'role-pm',
          name: 'Product Manager',
          description: 'Owns requirements',
          promptTemplate: 'Write product requirements.',
          inputHint: 'Brief idea',
          outputFormat: 'PRD',
          createdAt: '2026-05-10T00:00:00.000Z',
          updatedAt: '2026-05-10T00:00:00.000Z',
        },
      ],
    })
  })
})
