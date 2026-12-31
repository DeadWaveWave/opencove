import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

// A window shows an error with `toErrorMessage` or `toFailureMessage`: the text of the error itself is
// English, and a sentence such as "… failed" contradicts an outcome that is not known.

const RULE_ID = 'architecture.windowErrorMessage'

async function ruleOf() {
  const config = await loadArchitectureConfig()
  const rule = config.checks.forbiddenText.find(
    (candidate: { id: string }) => candidate.id === RULE_ID,
  )
  return { config, rule }
}

async function audit(root: string): Promise<Array<{ file: string; line: number }>> {
  const { config } = await ruleOf()
  const textOnly = { ...config, checks: { forbiddenText: config.checks.forbiddenText } }
  const report = await runArchitectureAudit({ root, config: textOnly })
  return report.violations.filter((item: { ruleId: string }) => item.ruleId === RULE_ID)
}

async function auditFiles(files: Record<string, string>) {
  const root = await mkdtemp(join(tmpdir(), 'opencove-window-error-message-'))
  try {
    for (const [name, contents] of Object.entries({ ...VARIANT_SOURCE_FILES, ...files })) {
      await mkdir(dirname(join(root, name)), { recursive: true })
      await writeFile(join(root, name), contents)
    }
    return (await audit(root)).map(item => `${item.file}:${item.line}`).sort()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

const CANVAS = 'src/contexts/workspace/presentation/renderer/components'

describe('architecture.windowErrorMessage', () => {
  it('is an error whose allowances are single files', async () => {
    const { rule } = await ruleOf()
    expect(rule.severity).toBe('error')
    for (const pattern of rule.allowedPatterns) {
      expect(pattern).not.toMatch(/[*?{}[\]]/)
    }
  })

  it('flags the text of an error, and a sentence in front of a translated one', async () => {
    expect(
      await auditFiles({
        [`${CANVAS}/A.ts`]:
          'export const a = (error: unknown) =>\n  error instanceof Error ? error.message : String(error)\n',
        [`${CANVAS}/B.ts`]:
          'export function b(cause: unknown) {\n  if (cause instanceof Error && cause.message.trim()) {\n    return cause.message\n  }\n}\n',
        [`${CANVAS}/C.ts`]:
          "export const c = () => t('messages.launchFailed', {\n  message: toErrorMessage(error),\n})\n",
        'src/app/renderer/shell/hooks/useD.ts':
          "export const d = () => translate('messages.launchFailed', { message: toErrorMessage(e) })\n",
      }),
    ).toEqual([
      'src/app/renderer/shell/hooks/useD.ts:1',
      `${CANVAS}/A.ts:2`,
      `${CANVAS}/B.ts:2`,
      `${CANVAS}/C.ts:1`,
    ])
  })

  it('leaves the shared functions, comments and code outside the windows alone', async () => {
    expect(
      await auditFiles({
        [`${CANVAS}/A.ts`]:
          "// error instanceof Error ? error.message : ''\nexport const a = () => toFailureMessage(error, message => t('messages.launchFailed', { message }))\nexport const b = { message: toErrorMessage(error) }\n",
        'src/contexts/agent/infrastructure/main/B.ts':
          'export const b = (error: unknown) => (error instanceof Error ? error.message : null)\n',
      }),
    ).toEqual([])
  })

  it('finds none in the windows', async () => {
    expect(await audit(process.cwd())).toEqual([])
  }, 60_000)

  it('has no allowance that is no longer needed', async () => {
    const { config, rule } = await ruleOf()
    const withoutAllowances = {
      ...config,
      checks: { forbiddenText: [{ ...rule, allowedPatterns: [] }] },
    }
    const report = await runArchitectureAudit({ root: process.cwd(), config: withoutAllowances })
    const files = new Set(
      report.violations
        .filter((item: { ruleId: string }) => item.ruleId === RULE_ID)
        .map((item: { file: string }) => item.file),
    )
    expect([...files].sort()).toEqual([...rule.allowedPatterns].sort())
  }, 60_000)
})
