import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { loadArchitectureConfig, runArchitectureAudit } from '../lib/architecture-rules.mjs'
import { VARIANT_SOURCE_FILES } from './variantFixtureSupport'

// The stored status of an agent stays 'running' while it waits or is idle. Three window functions
// decided by it before this rule existed.

const RULE_ID = 'architecture.storedAgentStatus'

async function audit(root: string): Promise<string[]> {
  const config = await loadArchitectureConfig()
  const textOnly = { ...config, checks: { forbiddenText: config.checks.forbiddenText } }
  const report = await runArchitectureAudit({ root, config: textOnly })
  return report.violations
    .filter((item: { ruleId: string }) => item.ruleId === RULE_ID)
    .map((item: { file: string; line: number }) => `${item.file}:${item.line}`)
    .sort()
}

describe('architecture.storedAgentStatus', () => {
  it('flags a comparison with a state that only the live observation knows', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-stored-agent-status-'))
    const canvas = 'src/contexts/workspace/presentation/renderer'
    const files = {
      ...VARIANT_SOURCE_FILES,
      [`${canvas}/A.ts`]: [
        "export const a = node.data.status === 'running'",
        "export const b = node?.data?.status !== 'standby'",
        "export const c = 'waiting' === agent.data.status",
        "export const ended = node.data.status === 'failed' || data.status === 'restoring'",
        "export const live = resolveAgentPresentation(node.data).status === 'running'",
      ].join('\n'),
      'src/contexts/workspace/application/nodeControl/B.ts':
        "export const b = node.data.status === 'running'\n",
    }
    try {
      for (const [name, contents] of Object.entries(files)) {
        await mkdir(dirname(join(root, name)), { recursive: true })
        await writeFile(join(root, name), contents)
      }
      expect(await audit(root)).toEqual([
        `${canvas}/A.ts:1`,
        `${canvas}/A.ts:2`,
        `${canvas}/A.ts:3`,
      ])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it('finds none in the windows', async () => {
    expect(await audit(process.cwd())).toEqual([])
  }, 60_000)
})
