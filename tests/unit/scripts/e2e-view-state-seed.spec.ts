import { readdir, readFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const rootDir = resolve(import.meta.dirname, '../../..')
const e2eDir = join(rootDir, 'tests/e2e')
const sanctionedHelper = 'tests/e2e/workspace-canvas.viewState.ts'
const viewStateKeyLiteral = 'opencove:m5.6:view-state'

async function listSources(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map(async entry => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        return await listSources(path)
      }
      return /\.(ts|tsx|mjs)$/.test(entry.name) ? [path] : []
    }),
  )
  return nested.flat()
}

describe('E2E view-state seeding', () => {
  it('writes the canvas view-state key only through the sanctioned helper', async () => {
    const offenders: string[] = []
    for (const path of await listSources(e2eDir)) {
      const file = relative(rootDir, path).replaceAll('\\', '/')
      if (file === sanctionedHelper) {
        continue
      }
      const source = await readFile(path, 'utf8')
      const mentionsKey =
        source.includes('viewStateStorageKey') || source.includes(viewStateKeyLiteral)
      if (mentionsKey && /\.setItem\s*\(/.test(source)) {
        offenders.push(file)
      }
    }

    expect(
      offenders,
      `These E2E files write the view-state key with localStorage.setItem in the running page. ` +
        `The outgoing renderer can still persist its in-memory camera after that write and before ` +
        `the reload, so the seed is lost (red main #805). Use seedWorkspaceViewport from ` +
        `tests/e2e/workspace-canvas.viewState.ts, which seeds the new document before hydration.`,
    ).toEqual([])
  })
})
