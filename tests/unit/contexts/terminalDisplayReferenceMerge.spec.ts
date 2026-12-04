import { describe, expect, it } from 'vitest'
import { mergePersistedAppStates } from '../../../src/shared/sync/mergePersistedAppStates'
import {
  DEFAULT_AGENT_SETTINGS,
  type AgentSettings,
} from '../../../src/contexts/settings/domain/agentSettings'
import {
  createTerminalDisplayReference,
  type TerminalDisplayMeasurement,
  type TerminalDisplayReference,
} from '../../../src/contexts/settings/domain/terminalDisplayCalibration'
import { mergeAgentSettings } from '../../../src/contexts/settings/domain/terminalDisplayReferenceMerge'

function measurement(overrides: Partial<TerminalDisplayMeasurement> = {}) {
  return {
    fontSize: 13,
    fontFamily: null,
    lineHeight: 1,
    letterSpacing: 0,
    cols: 81,
    rows: 24,
    cssCellWidth: 7.5,
    cssCellHeight: 15,
    effectiveDpr: 2,
    windowDevicePixelRatio: 1,
    visualViewportScale: 1,
    runtime: 'browser' as const,
    measuredAt: '2026-04-30T00:00:00.000Z',
    ...overrides,
  }
}

function reference(overrides: Partial<TerminalDisplayMeasurement> = {}): TerminalDisplayReference {
  return createTerminalDisplayReference({
    measurement: measurement(overrides),
    rendererKind: 'dom',
  })
}

function settings(
  terminalDisplayReference: TerminalDisplayReference | null,
  overrides: Partial<AgentSettings> = {},
): AgentSettings {
  return {
    ...DEFAULT_AGENT_SETTINGS,
    terminalFontSize: 13,
    terminalFontFamily: null,
    terminalDisplayReference,
    ...overrides,
  }
}

const A = reference({ measuredAt: '2026-04-30T00:00:01.000Z', cols: 81, cssCellWidth: 7.5 })
const B = reference({ measuredAt: '2026-04-30T00:00:02.000Z', cols: 90, cssCellWidth: 7.1 })
const legacy: TerminalDisplayReference = { version: 1, measurement: measurement({ cols: 70 }) }

describe('mergeAgentSettings terminal display baseline', () => {
  it('keeps the first saved baseline when another client captured concurrently', () => {
    // Ancestor had none; latest holds A; local (B) captured its own meanwhile.
    const merged = mergeAgentSettings(settings(A), settings(B), settings(null))
    expect(merged.terminalDisplayReference).toEqual(A)
  })

  it('keeps the first saved baseline on every repeated rebase', () => {
    let latest = settings(A)
    for (let i = 0; i < 3; i += 1) {
      latest = mergeAgentSettings(latest, settings(B), settings(null))
    }
    expect(latest.terminalDisplayReference).toEqual(A)
  })

  it('applies the first-wins rule when the ancestor baseline is not current (legacy)', () => {
    const merged = mergeAgentSettings(settings(A), settings(B), settings(legacy))
    expect(merged.terminalDisplayReference).toEqual(A)
  })

  it('applies first-wins when the font profile changed and latest holds the new profile baseline', () => {
    const profileA = reference({ fontSize: 15, measuredAt: '2026-04-30T00:00:03.000Z' })
    const profileB = reference({ fontSize: 15, measuredAt: '2026-04-30T00:00:04.000Z' })
    const merged = mergeAgentSettings(
      settings(profileA, { terminalFontSize: 15 }),
      settings(profileB, { terminalFontSize: 15 }),
      settings(A),
    )
    expect(merged.terminalFontSize).toBe(15)
    expect(merged.terminalDisplayReference).toEqual(profileA)
  })

  it('lets a deliberate replacement win on top of a current baseline', () => {
    const merged = mergeAgentSettings(settings(A), settings(B), settings(A))
    expect(merged.terminalDisplayReference).toEqual(B)
  })

  it('lets a deliberate replacement win even if another client also replaced it (last writer wins)', () => {
    const other = reference({ measuredAt: '2026-04-30T00:00:09.000Z', cols: 100 })
    const merged = mergeAgentSettings(settings(other), settings(B), settings(A))
    expect(merged.terminalDisplayReference).toEqual(B)
  })

  it('keeps latest when local did not touch the baseline', () => {
    const merged = mergeAgentSettings(settings(B), settings(A), settings(A))
    expect(merged.terminalDisplayReference).toEqual(B)
  })

  it('never merges the baseline field by field', () => {
    const merged = mergeAgentSettings(settings(A), settings(B), settings(null))
    expect(merged.terminalDisplayReference).toBe(A)
    const replaced = mergeAgentSettings(settings(B), settings(A), settings(legacy))
    expect(replaced.terminalDisplayReference).toBe(B)
    // Both sides changed different measurement fields of a current baseline: one value wins whole.
    const ancestor = settings(A)
    const latest = settings({ ...A, measurement: { ...A.measurement, cols: 120 } })
    const local = settings({ ...A, measurement: { ...A.measurement, cssCellWidth: 9 } })
    const mixed = mergeAgentSettings(latest, local, ancestor).terminalDisplayReference
    expect(mixed).toEqual(local.terminalDisplayReference)
  })

  it('treats a missing ancestor as no baseline yet', () => {
    expect(mergeAgentSettings(settings(A), settings(B), null).terminalDisplayReference).toEqual(A)
    expect(mergeAgentSettings(settings(null), settings(B), null).terminalDisplayReference).toEqual(
      B,
    )
  })

  it('falls back to latest for a settings key that local does not carry (no ancestor)', () => {
    const { uiFontSize: _omitted, ...withoutUiFontSize } = settings(B)
    const merged = mergeAgentSettings(
      settings(A, { uiFontSize: 20 }),
      withoutUiFontSize as AgentSettings,
      null,
    )
    expect(merged.uiFontSize).toBe(20)
    expect(merged.terminalDisplayReference).toEqual(A)
  })

  it('still merges the other settings fields from the 3-way rule', () => {
    const merged = mergeAgentSettings(
      settings(A, { uiFontSize: 20 }),
      settings(B, { terminalFontSize: 13, canvasInputMode: 'trackpad' }),
      settings(null),
    )
    expect(merged.uiFontSize).toBe(20)
    expect(merged.canvasInputMode).toBe('trackpad')
  })

  it('does not let another runtime baseline replace the current one', () => {
    const desktop = reference({ runtime: 'desktop', measuredAt: '2026-04-30T00:00:05.000Z' })
    const merged = mergeAgentSettings(settings(A), settings(desktop), settings(null))
    expect(merged.terminalDisplayReference).toEqual(A)
  })
})

describe('mergePersistedAppStates with the settings policy', () => {
  const state = (s: AgentSettings) => ({
    formatVersion: 1 as const,
    activeWorkspaceId: null,
    settings: s,
    workspaces: [],
  })

  it('applies the policy to the persisted settings', () => {
    const merged = mergePersistedAppStates(
      state(settings(A)),
      state(settings(B)),
      state(settings(null)),
      mergeAgentSettings,
    )
    expect(merged.settings.terminalDisplayReference).toEqual(A)
  })

  it('applies the policy when there is no ancestor snapshot', () => {
    const merged = mergePersistedAppStates(
      state(settings(A)),
      state(settings(B)),
      null,
      mergeAgentSettings,
    )
    expect(merged.settings.terminalDisplayReference).toEqual(A)
  })
})
