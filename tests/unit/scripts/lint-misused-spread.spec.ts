import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { lintProbes } from '../../support/oxlintProbe'

const rootDir = resolve(import.meta.dirname, '../../..')

const tsconfig = JSON.stringify({
  compilerOptions: { strict: true, lib: ['ES2022', 'DOM'], types: [] },
  include: ['src', 'tests'],
})

// The values of a DOMRect are getters of its prototype, so the copy has no `top` and no `height`
// although its type says so (issue #993).
const spreadRect = `export function moveRight(element: Element, left: number): { top: number } {
  return { ...element.getBoundingClientRect(), left }
}
`
const spreadHeaders = `export function withToken(init: { headers: Headers | [string, string][] }): object {
  return { ...init.headers, authorization: 'Bearer placeholder' }
}
`
const spreadPlain = `export function rename(node: { id: string; title: string }): object {
  return { ...node, title: 'New title' }
}
`
const spreadString = `export function characters(text: string): string[] {
  return [...text]
}
`

const probes = [
  { file: 'src/feature/rect.ts', source: spreadRect, refused: true },
  { file: 'src/feature/headers.ts', source: spreadHeaders, refused: true },
  { file: 'tests/unit/rect.spec.ts', source: spreadRect, refused: true },
  { file: 'src/feature/plain.ts', source: spreadPlain, refused: false },
  // Splitting a string into its code points is what the spread is for.
  { file: 'src/feature/characters.ts', source: spreadString, refused: false },
]

describe('spreads that silently lose values', () => {
  let refusedFiles = new Set<string>()

  beforeAll(async () => {
    // The flags of `pnpm lint` itself: without `--type-aware` the rule never runs and says nothing.
    const pkg = JSON.parse(await readFile(resolve(rootDir, 'package.json'), 'utf8'))
    const [command, ...lintArguments] = (pkg.scripts.lint as string).split(' ')
    expect(command).toBe('oxlint')

    const diagnostics = await lintProbes(
      [...probes, { file: 'tsconfig.json', source: tsconfig }],
      lintArguments.filter(argument => argument.startsWith('-')),
    )
    refusedFiles = new Set(
      diagnostics
        .filter(entry => entry.code.includes('no-misused-spread') && entry.severity === 'error')
        .map(entry => entry.filename),
    )
  }, 60_000)

  it.each(probes)(
    '$file is refused by the repository lint config: $refused',
    ({ file, refused }) => {
      expect(refusedFiles.has(file)).toBe(refused)
    },
  )
})
