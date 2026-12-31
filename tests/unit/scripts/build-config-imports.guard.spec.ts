import { existsSync, readFileSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { dirname, relative, resolve } from 'node:path'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const root = resolve(import.meta.dirname, '../../..')
const { dependencies, devDependencies } = JSON.parse(
  readFileSync(resolve(root, 'package.json'), 'utf8'),
) as Record<'dependencies' | 'devDependencies', Record<string, string>>
const packages = new Set([
  ...Object.keys(dependencies),
  ...Object.keys(devDependencies),
  ...builtinModules,
])

function resolveRelative(from: string, specifier: string): string | undefined {
  const base = resolve(dirname(from), specifier)
  return [base, `${base}.ts`, `${base}.mjs`, `${base}/index.ts`].find(
    path => /\.[a-z]+$/u.test(path) && existsSync(path),
  )
}

/** Every `file -> specifier` that the build configuration reaches and cannot load. */
function unloadableImports(entry: string): { visited: string[]; unloadable: string[] } {
  const visited = new Set<string>()
  const unloadable: string[] = []
  const pending = [entry]
  for (let file = pending.pop(); file; file = pending.pop()) {
    if (visited.has(file)) {
      continue
    }
    visited.add(file)
    // Without the types: a type-only import is gone when the configuration is loaded.
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    })
    for (const { fileName: specifier } of ts.preProcessFile(outputText).importedFiles) {
      const target = specifier.startsWith('.') ? resolveRelative(file, specifier) : undefined
      const name = specifier
        .split('/')
        .slice(0, specifier.startsWith('@') ? 2 : 1)
        .join('/')
      if (target) {
        pending.push(target)
      } else if (!specifier.startsWith('node:') && !packages.has(name)) {
        unloadable.push(`${relative(root, file)} -> ${specifier}`)
      }
    }
  }
  return { visited: [...visited].map(file => relative(root, file)), unloadable }
}

describe('build configuration', () => {
  // The aliases are part of the configuration, so they do not exist while it is being loaded. Type
  // checks, lint and Vitest resolve them, and only `pnpm build` would fail.
  it('reaches no module through an alias', () => {
    const { visited, unloadable } = unloadableImports(resolve(root, 'electron.vite.config.ts'))
    expect(visited).toContain('src/platform/persistence/sqlite/constants.ts')
    expect(unloadable).toEqual([])
  })
})
