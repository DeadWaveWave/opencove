import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

// The rule reads code only, so a cast such as `(window as unknown as { ... }).opencoveApi`, split
// over lines, is found like `window.opencoveApi`, and a mention in a comment or a string is not.

const RULE_ID = 'architecture.windowOpenCoveApiBoundary'
const INSTALLER = 'src/app/renderer/bootstrap/installDesktopOpenCoveApi.ts'

async function audit(files: Record<string, string>) {
  const config = await loadArchitectureConfig()
  const root = await mkdtemp(join(tmpdir(), 'opencove-window-api-boundary-'))
  try {
    for (const [name, contents] of Object.entries({ ...VARIANT_SOURCE_FILES, ...files })) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      await writeFile(join(root, name), contents)
    }
    // Only the text rules: the type-aware rule builds a program and has its own spec.
    const textOnly = { ...config, checks: { forbiddenText: config.checks.forbiddenText } }
    const report = await runArchitectureAudit({ root, config: textOnly })
    return report.violations.filter((item: { ruleId: string }) => item.ruleId === RULE_ID)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('architecture.windowOpenCoveApiBoundary', () => {
  it('is a code-only warn rule that allows the Desktop installer', async () => {
    const config = await loadArchitectureConfig()
    const rule = config.checks.forbiddenText.find(
      (candidate: { id: string }) => candidate.id === RULE_ID,
    )

    expect(rule.severity).toBe('warn')
    expect(rule.codeOnly).toBe(true)
    expect(rule.allowedPatterns).toContain(INSTALLER)
  })

  it('flags direct access, a cast split over lines and globalThis', async () => {
    const found = await audit({
      'src/contexts/workspace/presentation/renderer/hooks/useA.ts':
        'export const a = () => window.opencoveApi.meta\n',
      'src/contexts/workspace/presentation/renderer/hooks/useB.ts': [
        'export const b = () =>',
        '  (',
        '    window as unknown as { opencoveApi?: { controlSurface?: { invoke?: unknown } } }',
        '  ).opencoveApi?.controlSurface?.invoke',
        '',
      ].join('\n'),
      'src/app/renderer/shell/hooks/useC.ts': 'export const c = () => globalThis.opencoveApi\n',
    })

    expect(
      found.map((item: { file: string; line: number }) => `${item.file}:${item.line}`),
    ).toEqual([
      'src/app/renderer/shell/hooks/useC.ts:1',
      'src/contexts/workspace/presentation/renderer/hooks/useA.ts:1',
      'src/contexts/workspace/presentation/renderer/hooks/useB.ts:4',
    ])
  })

  it('reports one finding per line and ignores comments and strings', async () => {
    const found = await audit({
      'src/contexts/workspace/presentation/renderer/hooks/useD.ts': [
        '// window.opencoveApi is read through the adapter',
        "const label = 'window.opencoveApi'",
        'export const d = () => window.opencoveApi.meta.isTest || window.opencoveApi.meta.debug',
        '',
      ].join('\n'),
    })

    expect(found.map((item: { line: number }) => item.line)).toEqual([3])
  })

  it('allows boundary adapters and the installer', async () => {
    const found = await audit({
      [INSTALLER]: 'target.opencoveApi = createDesktopOpenCoveApi(target.__opencoveBridge)\n',
      'src/contexts/workspace/presentation/renderer/workspaceApi.ts':
        'export const api = () => window.opencoveApi.workspace\n',
    })

    expect(found).toEqual([])
  })
})
