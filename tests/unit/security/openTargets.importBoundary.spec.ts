import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = resolve(__dirname, '../../../src')

// Executable "Open in" definitions live in one Main-owned store. Only the workspace IPC
// registration may import the store and the runner; nothing that Worker clients, the control
// surface, plugins or synced persistence reach may do so (invariant I1 of the open targets spec).
const GUARDED_MODULES = ['OpenTargetStore', 'customOpenTargetRunner']
const ALLOWED_IMPORTERS = new Set([
  `contexts${sep}workspace${sep}presentation${sep}main-ipc${sep}register.ts`,
  `contexts${sep}workspace${sep}infrastructure${sep}openers${sep}OpenTargetStore.ts`,
  `contexts${sep}workspace${sep}infrastructure${sep}openers${sep}customOpenTargetRunner.ts`,
])
const FORBIDDEN_AREAS = [
  `app${sep}main${sep}controlSurface`,
  `app${sep}worker`,
  `contexts${sep}plugins`,
  `platform${sep}persistence`,
  `contexts${sep}settings`,
]

function listSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const full = join(directory, entry.name)
    if (entry.isDirectory()) {
      return listSourceFiles(full)
    }
    return /\.(ts|tsx)$/.test(entry.name) && !/\.(spec|test)\.tsx?$/.test(entry.name) ? [full] : []
  })
}

function importersOf(moduleName: string): string[] {
  const pattern = new RegExp(
    `from\\s+['"][^'"]*/${moduleName}['"]|import\\(['"][^'"]*/${moduleName}['"]\\)`,
  )
  return listSourceFiles(SRC)
    .filter(file => pattern.test(readFileSync(file, 'utf8')))
    .map(file => relative(SRC, file))
}

describe('open targets import boundary', () => {
  it.each(GUARDED_MODULES)('only the workspace IPC registration imports %s', moduleName => {
    const importers = importersOf(moduleName)

    expect(importers.filter(file => !ALLOWED_IMPORTERS.has(file))).toEqual([])
    for (const file of importers) {
      expect(FORBIDDEN_AREAS.some(area => file.startsWith(area))).toBe(false)
    }
  })

  it('is wired: the workspace IPC registration does import the store and the runner', () => {
    const registration = `contexts${sep}workspace${sep}presentation${sep}main-ipc${sep}register.ts`
    expect(importersOf('OpenTargetStore')).toContain(registration)
    expect(importersOf('customOpenTargetRunner')).toContain(registration)
  })

  it('keeps the store file name out of everything except the store itself', () => {
    const offenders = listSourceFiles(SRC)
      .filter(file => readFileSync(file, 'utf8').includes('open-targets.json'))
      .map(file => relative(SRC, file))
    expect(offenders).toEqual([
      `contexts${sep}workspace${sep}infrastructure${sep}openers${sep}OpenTargetStore.ts`,
    ])
  })
})
