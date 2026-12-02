// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// pnpm 11 and 12 changed three things this repository depends on: settings live in
// pnpm-workspace.yaml (the `pnpm` field of package.json is not read), install scripts of
// dependencies need an `allowBuilds` entry, and `pnpm run <script> -- <args>` forwards the `--`
// to the script instead of dropping it, so `vitest -- --run` would treat `--run` as a file filter.

const rootDir = resolve(import.meta.dirname, '../../..')

function read(path: string): string {
  return readFileSync(resolve(rootDir, path), 'utf8')
}

const workflowNames = readdirSync(resolve(rootDir, '.github/workflows')).filter(name =>
  name.endsWith('.yml'),
)

const packageJson = JSON.parse(read('package.json')) as {
  packageManager?: string
  engines?: Record<string, string>
  scripts: Record<string, string>
  pnpm?: unknown
}

describe('pnpm toolchain pin', () => {
  it('pins pnpm 12 in packageManager and engines', () => {
    expect(packageJson.packageManager).toMatch(/^pnpm@12\.\d+\.\d+$/)
    expect(packageJson.engines?.pnpm).toBe('>=12')
  })

  it('keeps every pnpm setting out of package.json, where pnpm 11 and later ignore it', () => {
    expect(packageJson.pnpm).toBeUndefined()
    const workspace = read('pnpm-workspace.yaml')
    for (const key of ['allowBuilds', 'overrides', 'patchedDependencies']) {
      expect(workspace, key).toMatch(new RegExp(`^${key}:$`, 'm'))
    }
  })

  it('allows the install scripts of the native modules and nothing else', () => {
    const block = read('pnpm-workspace.yaml').match(/^allowBuilds:\n((?: {2}.+\n)+)/m)?.[1] ?? ''
    const allowed = [...block.matchAll(/^ {2}(\S+): true$/gm)].map(match => match[1])
    expect(allowed.sort()).toEqual(['better-sqlite3', 'node-pty'])
  })

  it('has every pnpm/action-setup step read packageManager instead of repeating a version', () => {
    for (const name of workflowNames) {
      const steps = read(`.github/workflows/${name}`).split(/\n(?= {6}- name: )/)
      for (const step of steps.filter(text => text.includes('uses: pnpm/action-setup'))) {
        expect(step, name).not.toMatch(/^\s+version:/m)
      }
    }
  })
})

describe('pnpm 12 argument passing', () => {
  const separator = /\bpnpm (?:run )?(?!exec\b|dlx\b)[a-z][\w:.-]* -- /

  it('has no package.json script that passes `--` through a pnpm script', () => {
    for (const [name, command] of Object.entries(packageJson.scripts)) {
      expect(command, name).not.toMatch(separator)
    }
  })

  it('has no workflow command that passes `--` through a pnpm script', () => {
    for (const name of workflowNames) {
      for (const line of read(`.github/workflows/${name}`).split('\n')) {
        expect(line, name).not.toMatch(separator)
      }
    }
  })

  it('has no script that spawns `pnpm test` with a `--` separator', () => {
    for (const name of readdirSync(resolve(rootDir, 'scripts')).filter(n => n.endsWith('.mjs'))) {
      expect(read(`scripts/${name}`), name).not.toMatch(/\['test',\s*'--'/)
    }
  })
})
