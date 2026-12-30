import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { lintProbes } from '../../support/oxlintProbe'

const rootDir = resolve(import.meta.dirname, '../../..')
const readRepositoryFile = (path: string) => readFile(resolve(rootDir, path), 'utf8')

// The probes belong to the TypeScript projects of the repository, which decide what a type-aware
// rule can see: an import that a project cannot resolve is `any`, and then the rule says nothing.
const projectFiles = [
  'tsconfig.json',
  'tsconfig.node.json',
  'tsconfig.web.json',
  'tsconfig.tests.json',
  'tests/tsconfig.json',
]

const sessionClass = `export class Session {
  readonly id = 'session-1'
  close(): void {}
}
`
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
const spreadImported = `import type { Session } from '@shared/session'
export function copy(session: Session): object {
  return { ...session }
}
`
const floatingPromise = `export function save(write: () => Promise<void>): void {
  write()
}
`
const floatingPromiseModule = `fetch('https://example.test')
`
const markedPromise = `export function save(write: () => Promise<void>): void {
  void write()
}
`

const spread = 'no-misused-spread'
const floating = 'no-floating-promises'
const probes = [
  { rule: spread, file: 'src/shared/rect.ts', source: spreadRect, refused: true },
  { rule: spread, file: 'src/shared/headers.ts', source: spreadHeaders, refused: true },
  { rule: spread, file: 'src/shared/imported.ts', source: spreadImported, refused: true },
  { rule: spread, file: 'tests/unit/rect.spec.ts', source: spreadRect, refused: true },
  { rule: spread, file: 'tests/unit/imported.spec.ts', source: spreadImported, refused: true },
  { rule: spread, file: 'src/shared/plain.ts', source: spreadPlain, refused: false },
  // Splitting a string into its code points is what the spread is for.
  { rule: spread, file: 'src/shared/characters.ts', source: spreadString, refused: false },
  { rule: floating, file: 'src/shared/save.ts', source: floatingPromise, refused: true },
  { rule: floating, file: 'src/shared/marked.ts', source: markedPromise, refused: false },
  { rule: floating, file: 'scripts/report.mjs', source: floatingPromiseModule, refused: true },
  { rule: floating, file: 'harness/report.mjs', source: floatingPromiseModule, refused: true },
  // Tests have findings that nobody has judged yet.
  { rule: floating, file: 'tests/unit/save.spec.ts', source: floatingPromise, refused: false },
]

describe('type-aware lint rules', () => {
  let refused = new Set<string>()

  beforeAll(async () => {
    // The flags of `pnpm lint` itself: without `--type-aware` the rules never run and say nothing.
    const pkg = JSON.parse(await readRepositoryFile('package.json'))
    const [command, ...lintArguments] = (pkg.scripts.lint as string).split(' ')
    expect(command).toBe('oxlint')

    const projects = await Promise.all(
      projectFiles.map(async file => ({ file, source: await readRepositoryFile(file) })),
    )
    const diagnostics = await lintProbes(
      [...probes, { file: 'src/shared/session.ts', source: sessionClass }, ...projects],
      lintArguments.filter(argument => argument.startsWith('-')),
    )
    refused = new Set(
      diagnostics
        .filter(entry => entry.severity === 'error')
        .map(entry => `${/\((.+)\)$/.exec(entry.code)?.[1]} ${entry.filename}`),
    )
  }, 60_000)

  it.each(probes)('$rule refuses $file: $refused', probe => {
    expect(refused.has(`${probe.rule} ${probe.file}`)).toBe(probe.refused)
  })
})
