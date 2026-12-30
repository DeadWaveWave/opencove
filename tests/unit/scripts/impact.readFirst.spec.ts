import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { READ_FIRST, resolveReadFirst } from '../../../scripts/lib/impact/read-first.mjs'

const ROOT = join(import.meta.dirname, '../../..')

describe('pnpm impact read-first map', () => {
  it.each(READ_FIRST)('$doc exists and every registered path still matches a file', rule => {
    expect(existsSync(join(ROOT, rule.doc))).toBe(true)
    // A path that matches nothing means the code moved and the reminder silently stopped working.
    const dead = rule.paths.filter(path => {
      if (path.endsWith('/')) {
        return !existsSync(join(ROOT, path))
      }
      const folder = join(ROOT, dirname(path))
      const prefix = path.slice(dirname(path).length + 1)
      return !(existsSync(folder) && readdirSync(folder).some(name => name.startsWith(prefix)))
    })
    expect(dead).toEqual([])
  })

  it('names a document once, with the files that asked for it', () => {
    const canvas =
      'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/CanvasEffects.tsx'
    const store = 'src/contexts/workspace/presentation/renderer/store/canvasStore.ts'
    expect(resolveReadFirst([canvas, store, 'src/shared/lib/core.ts'])).toEqual([
      expect.objectContaining({
        doc: 'docs/architecture/CANVAS_STATE_RULES.md',
        files: [canvas, store],
      }),
    ])
  })

  it('stays quiet for paths no document covers', () => {
    expect(resolveReadFirst(['src/contexts/task/domain/task.ts', 'README.md'])).toEqual([])
  })

  // The trigger in DEVELOPMENT.md is what an agent reads before running `pnpm impact`.
  it('links every document from DEVELOPMENT.md', () => {
    const guide = readFileSync(join(ROOT, 'DEVELOPMENT.md'), 'utf8')
    expect(READ_FIRST.map(rule => rule.doc).filter(doc => !guide.includes(doc))).toEqual([])
  })
})
