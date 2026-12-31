// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { READ_FIRST } from '../../../scripts/lib/impact/read-first.mjs'
import { listRepositoryFiles } from '../../../scripts/lib/repo-files.mjs'

const root = resolve(import.meta.dirname, '../../..')

/** The camelCase names a document sets in code: `useSample`, `endSample()`. */
function namesInCode(markdown: string): string[] {
  return [...markdown.matchAll(/`([A-Za-z]\w*)(?:\(\))?`/g)]
    .map(match => match[1]!)
    .filter(name => /[a-z][A-Z]/.test(name))
}

function namesWithoutCode(names: string[], files: string[], read: (file: string) => string) {
  const left = new Map(names.map(name => [name, new RegExp(`\\b${name}\\b`)]))
  for (const file of files) {
    const source = read(file)
    for (const [name, wholeName] of left) {
      if (source.includes(name) && wholeName.test(source)) {
        left.delete(name)
      }
    }
  }
  return left
}

describe('names in the documents that `pnpm impact` says to read first', () => {
  it('takes single names only, and compares whole names', () => {
    const names = namesInCode('`useSample`, `endSample()`, `src/sampleFile.ts`, `store`, plainText')
    expect(names).toEqual(['useSample', 'endSample'])
    const gone = namesWithoutCode(names, ['useSampleList()', 'endSample()'], source => source)
    expect([...gone.keys()]).toEqual(['useSample'])
  })

  // An author who must read a document follows it. A name that is gone sends them looking for it,
  // or has them write it a second time. A retired name may stay as long as a guard forbids it: the
  // guard then holds the name.
  it('still exist in the code', () => {
    const documents = new Map<string, string[]>(
      READ_FIRST.map(({ doc }) => [doc, namesInCode(readFileSync(join(root, doc), 'utf8'))]),
    )
    expect(documents.get('docs/architecture/CANVAS_STATE_RULES.md')!.length).toBeGreaterThan(100)
    const code = listRepositoryFiles(root).filter(
      file =>
        /^(?:src|tests|scripts|harness)\/.*\.(?:[cm]?[jt]sx?|json)$/.test(file) &&
        existsSync(join(root, file)),
    )
    const gone = namesWithoutCode([...documents.values()].flat(), code, file =>
      readFileSync(join(root, file), 'utf8'),
    )
    expect(
      [...documents].flatMap(([doc, names]) =>
        names.filter(name => gone.has(name)).map(name => `${doc}: ${name}`),
      ),
    ).toEqual([])
  })
})
