import React, { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import {
  DEFAULT_AGENT_SETTINGS,
  type AgentSettings,
} from '../../../src/contexts/settings/domain/agentSettings'
import { AppearanceSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/AppearanceSection'
import { ExperimentalSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/ExperimentalSection'
import { TerminalAppearanceSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/TerminalAppearanceSection'
import { isNormalizedAgentSettings } from '../../support/normalizedAgentSettings'

vi.mock('@app/renderer/shell/hooks/useSystemFonts', () => ({
  useSystemFonts: () => ({ fonts: [], isLoading: false }),
}))
vi.mock(
  '@contexts/settings/presentation/renderer/settingsPanel/TerminalDisplayCalibrationRow',
  () => ({ TerminalDisplayCalibrationRow: () => null }),
)

type SectionProps = {
  settings: AgentSettings
  change: (patch: Partial<AgentSettings>) => void
}
const noop = () => undefined
const initial: AgentSettings = {
  ...DEFAULT_AGENT_SETTINGS,
  uiFontSize: 18,
  terminalFontSize: 13,
  websiteWindowPolicy: {
    ...DEFAULT_AGENT_SETTINGS.websiteWindowPolicy,
    enabled: true,
    maxActiveCount: 2,
    discardAfterMinutes: 20,
  },
}

function Appearance({ settings, change }: SectionProps) {
  return (
    <AppearanceSection
      uiTheme={settings.uiTheme}
      pixelEffects={settings}
      onChangePixelEffect={noop}
      onChangeCanvasBackgroundStyle={noop}
      uiFontSize={settings.uiFontSize}
      windowKindColorsEnabled={settings.windowKindColorsEnabled}
      windowMaterial={settings.windowMaterial}
      onChangeUiTheme={noop}
      onChangeUiFontSize={uiFontSize => change({ uiFontSize })}
      onChangeWindowKindColors={noop}
      onChangeWindowMaterial={noop}
      canvasFarViewEnabled={settings.canvasFarViewEnabled}
      onChangeCanvasFarView={noop}
    />
  )
}

function Terminal({ settings, change }: SectionProps) {
  return (
    <TerminalAppearanceSection
      terminalFontSize={settings.terminalFontSize}
      terminalFontFamily={settings.terminalFontFamily}
      terminalBackground={settings.terminalBackground}
      terminalDisplayAutoReferenceEnabled
      terminalDisplayCalibrationCompensationEnabled
      terminalDisplayReference={null}
      onChangeTerminalFontSize={terminalFontSize => change({ terminalFontSize })}
      onChangeTerminalFontFamily={noop}
      onChangeTerminalBackground={noop}
      onChangeTerminalDisplayAutoReferenceEnabled={noop}
      onChangeTerminalDisplayCalibrationCompensationEnabled={noop}
      onChangeTerminalDisplayReference={noop}
    />
  )
}

function Website({ settings, change }: SectionProps) {
  return (
    <ExperimentalSection
      websiteWindowPolicy={settings.websiteWindowPolicy}
      browserDefaultMode={settings.browserDefaultMode}
      browserSearchEngine={settings.browserSearchEngine}
      websiteWindowPasteEnabled={false}
      onChangeWebsiteWindowPolicy={websiteWindowPolicy => change({ websiteWindowPolicy })}
      onChangeBrowserDefaultMode={noop}
      onChangeBrowserSearchEngine={noop}
      onChangeWebsiteWindowPasteEnabled={noop}
    />
  )
}

/** Every number field that writes a setting directly, with its accepted range. */
const FIELDS: ReadonlyArray<{
  testId: string
  Section: (props: SectionProps) => React.JSX.Element
  read: (settings: AgentSettings) => number
  min: number
  max: number
}> = [
  {
    testId: 'settings-ui-font-size',
    Section: Appearance,
    read: settings => settings.uiFontSize,
    min: 14,
    max: 24,
  },
  {
    testId: 'settings-terminal-font-size',
    Section: Terminal,
    read: settings => settings.terminalFontSize,
    min: 10,
    max: 22,
  },
  {
    testId: 'settings-website-window-max-active',
    Section: Website,
    read: settings => settings.websiteWindowPolicy.maxActiveCount,
    min: 1,
    max: 6,
  },
  {
    testId: 'settings-website-window-discard-after',
    Section: Website,
    read: settings => settings.websiteWindowPolicy.discardAfterMinutes,
    min: 1,
    max: 240,
  },
]

describe.each(FIELDS)('$testId', ({ testId, Section, read, min, max }) => {
  beforeEach(async () => {
    await applyUiLanguage('en')
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function setup() {
    const stored: AgentSettings[] = []
    function Owner() {
      const [settings, setSettings] = useState(initial)
      return (
        <Section
          settings={settings}
          change={patch => {
            const next = { ...settings, ...patch }
            stored.push(next)
            setSettings(next)
          }}
        />
      )
    }
    render(<Owner />)
    const input = screen.getByTestId<HTMLInputElement>(testId)
    /** Types as a person does: select all, then one digit after another. */
    const type = (text: string) => {
      fireEvent.change(input, { target: { value: '' } })
      for (let length = 1; length <= text.length; length += 1) {
        fireEvent.change(input, { target: { value: text.slice(0, length) } })
      }
    }
    return { input, type, stored }
  }

  it.each([
    ['the smallest value', String(min), min],
    ['the largest value', String(max), max],
    ['a value above the range', String(max * 10), max],
    ['zero', '0', min],
  ])('stores only values a setting may hold while typing %s', (_label, text, expected) => {
    const { input, type, stored } = setup()
    type(text)
    fireEvent.blur(input)
    expect(stored.filter(settings => !isNormalizedAgentSettings(settings))).toEqual([])
    expect(read(stored.at(-1)!)).toBe(expected)
    expect(input.value).toBe(String(expected))
  })

  it('keeps the stored value when the field is emptied', () => {
    const { input, stored } = setup()
    fireEvent.change(input, { target: { value: '' } })
    expect(input.value).toBe('')
    fireEvent.blur(input)
    expect(stored).toEqual([])
    expect(input.value).toBe(String(read(initial)))
  })
})
