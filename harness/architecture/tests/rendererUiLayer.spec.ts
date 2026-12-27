import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

// The design-system controls and the translations live under src/app/renderer but form their own
// `renderer-ui` layer: every renderer presentation may use them, and they depend only on
// themselves and shared (plus the settings values the translations and provider icons read).

async function layerFindings(files: Record<string, string>) {
  const config = await loadArchitectureConfig()
  const root = await mkdtemp(join(tmpdir(), 'opencove-renderer-ui-layer-'))
  try {
    for (const [name, contents] of Object.entries({ ...VARIANT_SOURCE_FILES, ...files })) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      await writeFile(join(root, name), contents)
    }
    const layersOnly = {
      ...config,
      checks: { layerDependencies: config.checks.layerDependencies },
    }
    const report = await runArchitectureAudit({ root, config: layersOnly })
    return report.violations
      .filter((item: { ruleId: string }) => item.ruleId === 'architecture.layerDependency')
      .map((item: { file: string; line: number }) => `${item.file}:${item.line}`)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('renderer-ui layer', () => {
  it('lets context presentations and the app renderer use the controls and translations', async () => {
    const found = await layerFindings({
      'src/app/renderer/components/ui/Button.tsx': 'export const Button = () => null\n',
      'src/app/renderer/i18n/index.ts': 'export const useTranslation = () => ({})\n',
      'src/app/renderer/components/CoveSelect.tsx': 'export const CoveSelect = () => null\n',
      'src/contexts/settings/presentation/renderer/Section.tsx': [
        "import { Button } from '@app/renderer/components/ui/Button'",
        "import { useTranslation } from '@app/renderer/i18n'",
        "import { CoveSelect } from '@app/renderer/components/CoveSelect'",
        'export const Section = [Button, useTranslation, CoveSelect]',
        '',
      ].join('\n'),
      'src/app/renderer/shell/Shell.tsx': [
        "import { Button } from '@app/renderer/components/ui/Button'",
        'export const Shell = Button',
        '',
      ].join('\n'),
    })

    expect(found).toEqual([])
  })

  it('keeps the layer from reaching the app shell or other context layers', async () => {
    const found = await layerFindings({
      'src/app/renderer/shell/store/useAppStore.ts': 'export const useAppStore = {}\n',
      'src/contexts/workspace/presentation/renderer/view.ts': 'export const view = {}\n',
      'src/contexts/settings/domain/agentSettings.ts': 'export const DEFAULT_UI_LANGUAGE = "en"\n',
      'src/contexts/settings/domain/other.ts': 'export const other = 1\n',
      'src/app/renderer/components/ui/Menu.tsx': [
        "import { useAppStore } from '@app/renderer/shell/store/useAppStore'",
        "import { view } from '@contexts/workspace/presentation/renderer/view'",
        "import { other } from '@contexts/settings/domain/other'",
        'export const Menu = [useAppStore, view, other]',
        '',
      ].join('\n'),
      'src/app/renderer/i18n/index.ts': [
        "import { DEFAULT_UI_LANGUAGE } from '@contexts/settings/domain/agentSettings'",
        'export const language = DEFAULT_UI_LANGUAGE',
        '',
      ].join('\n'),
    })

    expect(found).toEqual([
      'src/app/renderer/components/ui/Menu.tsx:1',
      'src/app/renderer/components/ui/Menu.tsx:2',
      'src/app/renderer/components/ui/Menu.tsx:3',
    ])
  })
})
