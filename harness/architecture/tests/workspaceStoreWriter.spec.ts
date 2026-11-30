import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

// S9 of #647 retired the canvas-state ratchet. Its `workspace-writer` counter (every mention of
// `setWorkspaces` and of `useAppStore.setState` under `src/`) is now a forbidden-text rule with two
// allowed files: the worker connection state (connection state, not workspaces) and the managed
// Claude compatibility notice (a `@compat-file` that writes the persist notice).

const RULE_ID = 'architecture.workspaceStoreWriter'
const CONNECTION_STATE = 'src/app/renderer/shell/hooks/workerSync/workerConnectionState.ts'
const COMPAT_NOTICE =
  'src/contexts/workspace/presentation/renderer/utils/managedClaudeCompatibilityNotice.ts'

async function ruleOf() {
  const config = await loadArchitectureConfig()
  const rule = config.checks.forbiddenText.find(
    (candidate: { id: string }) => candidate.id === RULE_ID,
  )
  return { config, rule }
}

async function audit(files: Record<string, string>) {
  const { config } = await ruleOf()
  const root = await mkdtemp(join(tmpdir(), 'opencove-workspace-store-writer-'))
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

describe('architecture.workspaceStoreWriter', () => {
  it('is configured as an error that allows exactly its two files', async () => {
    const { rule } = await ruleOf()

    expect(rule).toBeDefined()
    expect(rule.severity).toBe('error')
    expect(new RegExp(rule.pattern).test('useAppStore.setState(')).toBe(true)
    expect(new RegExp(rule.pattern).test('setWorkspaces')).toBe(true)
    expect([...rule.allowedPatterns].sort()).toEqual([COMPAT_NOTICE, CONNECTION_STATE].sort())
    // A glob would let a new writer in under a folder: each allowance is one file.
    for (const pattern of rule.allowedPatterns) {
      expect(pattern).not.toMatch(/[*?{}[\]]/)
    }
    expect(rule.doc).toContain('ARCHITECTURE.md')
  })

  it('flags a writer in code, with a line break or spaces around the dot', async () => {
    const found = await audit({
      'src/contexts/workspace/presentation/renderer/components/A.ts':
        'export const a = () => useAppStore.setState({ x: 1 })\n',
      'src/contexts/workspace/presentation/renderer/components/B.ts':
        'export const b = () => useAppStore\n  .setState({ x: 1 })\n',
      'src/contexts/workspace/presentation/renderer/components/C.ts':
        'export const c = (set: Fn) => set.setWorkspaces\n',
      'src/app/renderer/shell/hooks/useD.ts': 'const { setWorkspaces } = store\n',
      'src/app/renderer/shell/hooks/useE.ts': 'useAppStore . setState({})\n',
    })

    expect(found.map((item: { file: string }) => item.file).sort()).toEqual([
      'src/app/renderer/shell/hooks/useD.ts',
      'src/app/renderer/shell/hooks/useE.ts',
      'src/contexts/workspace/presentation/renderer/components/A.ts',
      'src/contexts/workspace/presentation/renderer/components/B.ts',
      'src/contexts/workspace/presentation/renderer/components/C.ts',
    ])
    expect(found.every((item: { severity: string }) => item.severity === 'error')).toBe(true)
    expect(found.find((item: { file: string }) => item.file.endsWith('B.ts'))?.line).toBe(1)
  })

  it('does not flag a comment or a string that mentions a writer', async () => {
    const found = await audit({
      'src/contexts/workspace/presentation/renderer/components/F.ts':
        "// never call useAppStore.setState here\n/* setWorkspaces */\nexport const note = 'useAppStore.setState and setWorkspaces'\nexport const t = `useAppStore\n.setState`\n",
    })

    expect(found).toEqual([])
  })

  it('allows the two files it names, and reading the store', async () => {
    const found = await audit({
      [CONNECTION_STATE]: 'export const w = () => useAppStore.setState({ connected: true })\n',
      [COMPAT_NOTICE]: 'export const n = () => useAppStore.setState({ notice: null })\n',
      'src/contexts/workspace/presentation/renderer/components/Reader.ts':
        'export const read = () => useAppStore.getState().workspaces\n',
    })

    expect(found).toEqual([])
  })

  it('finds no writer in the tree it guards', async () => {
    const { config } = await ruleOf()
    const textOnly = { ...config, checks: { forbiddenText: config.checks.forbiddenText } }

    const report = await runArchitectureAudit({ root: process.cwd(), config: textOnly })

    expect(report.violations.filter((item: { ruleId: string }) => item.ruleId === RULE_ID)).toEqual(
      [],
    )
  }, 60_000)
})
