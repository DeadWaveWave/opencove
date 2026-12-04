// @vitest-environment node
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// pnpm 11 and 12 changed three things this repository depends on: settings live in
// pnpm-workspace.yaml (the `pnpm` field of package.json is not read), install scripts of
// dependencies need an `allowBuilds` entry, and `pnpm run <script> -- <args>` forwards the `--`
// to the script instead of dropping it, so `vitest -- --run` would treat `--run` as a file filter.

const rootDir = resolve(import.meta.dirname, '../../..')

// The first pnpm this branch was verified with. Raise it when the pin moves; never lower it.
const MIN_PNPM = [12, 26, 0]

function read(path: string): string {
  return readFileSync(resolve(rootDir, path), 'utf8')
}

function walk(directory: string, accept: (path: string) => boolean): string[] {
  const found: string[] = []
  for (const entry of readdirSync(resolve(rootDir, directory))) {
    if (entry === 'node_modules' || entry === '.git') {
      continue
    }
    const path = join(directory, entry)
    if (statSync(resolve(rootDir, path)).isDirectory()) {
      found.push(...walk(path, accept))
    } else if (accept(path)) {
      found.push(path)
    }
  }
  return found
}

const workflowFiles = walk('.github/workflows', path => /\.ya?ml$/.test(path))

const packageJson = JSON.parse(read('package.json')) as {
  packageManager?: string
  engines?: Record<string, string>
  scripts: Record<string, string>
  pnpm?: unknown
}

// The entries of one top-level map of pnpm-workspace.yaml, as `key: value` lines with quotes removed.
function workspaceMap(name: string): Record<string, string> {
  const block = read('pnpm-workspace.yaml').match(new RegExp(`^${name}:\\n((?: {2}.+\\n)+)`, 'm'))
  const entries: Record<string, string> = {}
  for (const line of (block?.[1] ?? '').split('\n').filter(Boolean)) {
    const match = line.match(/^ {2}'?([^':]+(?::[^':]+)?)'?: '?(.+?)'?$/)
    if (match) {
      entries[match[1]!.replace(/'/g, '')] = match[2]!
    }
  }
  return entries
}

describe('pnpm toolchain pin', () => {
  it('pins at least the verified pnpm 12 in packageManager, and pnpm 12 in engines', () => {
    const match = packageJson.packageManager?.match(/^pnpm@(\d+)\.(\d+)\.(\d+)$/)
    expect(match, packageJson.packageManager).not.toBeNull()
    const version = match!.slice(1).map(Number)
    expect(version[0]).toBe(MIN_PNPM[0])
    const atLeast =
      version[1]! > MIN_PNPM[1]! || (version[1] === MIN_PNPM[1] && version[2]! >= MIN_PNPM[2]!)
    expect(atLeast, `${packageJson.packageManager} is older than pnpm@${MIN_PNPM.join('.')}`).toBe(
      true,
    )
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
    const allowed = Object.entries(workspaceMap('allowBuilds'))
      .filter(([, value]) => value === 'true')
      .map(([name]) => name)
    expect(allowed.sort()).toEqual(['better-sqlite3', 'node-pty'])
  })

  it('pins the exact overrides, which decide the resolved tree', () => {
    expect(workspaceMap('overrides')).toEqual({
      '@electron/rebuild': '4.0.4',
      'ajv@6.12.6': '6.14.0',
      'ajv@8.17.1': '8.18.0',
      'esbuild@0.18.20': '0.25.12',
      'minimatch@3.1.2': '3.1.4',
      'minimatch@5.1.6': '5.1.8',
      'minimatch@9.0.5': '9.0.7',
      'minimatch@10.1.2': '10.2.3',
      'node-abi': '4.35.0',
    })
  })

  it('pins the exact patched dependencies, key and patch path', () => {
    expect(workspaceMap('patchedDependencies')).toEqual({
      '@xterm/addon-webgl@0.19.0': 'patches/@xterm__addon-webgl@0.19.0.patch',
      'node-pty@1.1.0': 'patches/node-pty@1.1.0.patch',
    })
    for (const path of Object.values(workspaceMap('patchedDependencies'))) {
      expect(() => statSync(resolve(rootDir, path)), path).not.toThrow()
    }
  })

  it('sets the package import method under both names on the Windows installs', () => {
    // pnpm 9 reads only npm_config_*, pnpm 12 only pnpm_config_*; an older ref built by the
    // release workflow installs with its own pnpm.
    for (const name of ['ci.yml', 'release.yml']) {
      const workflow = read(`.github/workflows/${name}`)
      expect(workflow, name).toMatch(/^\s+pnpm_config_package_import_method: /m)
      expect(workflow, name).toMatch(/^\s+npm_config_package_import_method: /m)
    }
  })
})

describe('pnpm setup in CI', () => {
  const COMPOSITE = '.github/actions/setup-pnpm'
  const COMPOSITE_USE = /^\s+uses: \.\/\.github\/actions\/setup-pnpm\s*$/m

  // Every file under .github (workflows, composite actions) except the one composite action.
  const githubFiles = walk('.github', path => /\.ya?ml$/.test(path))

  // Jobs of a workflow file: the text of each two-space-indented key under `jobs:`.
  function jobs(workflow: string): Array<{ name: string; text: string }> {
    const body = workflow.split(/^jobs:\s*$/m)[1] ?? ''
    return body
      .split(/\n(?= {2}[A-Za-z0-9_-]+:[ \t]*$)/m)
      .map(text => ({ name: text.trim().split('\n')[0]!.trim().replace(/:$/, ''), text }))
      .filter(job => job.name !== '')
  }

  const withoutComments = (text: string): string => text.replace(/^\s*#.*$/gm, '')

  it('puts pnpm itself in one composite action, from pnpm/setup, with no runtime install', () => {
    const action = read(`${COMPOSITE}/action.yml`)
    expect(action).toMatch(/uses: pnpm\/setup@v3\s*$/m)
    expect(action).toMatch(/^\s+install: 'false'\s*$/m)
    expect(action).toMatch(/^\s+cache: 'true'\s*$/m)
    // .nvmrc would otherwise make pnpm/setup install Node.js; actions/setup-node owns Node.js.
    expect(action).toMatch(/^\s+node-version-file: 'false'\s*$/m)
    expect(withoutComments(action)).not.toMatch(/^\s+runtime:/m)
    expect(withoutComments(action)).not.toMatch(/\bnpm install|\bnpx /)
  })

  it('pins the same exact pnpm in the composite action as in packageManager', () => {
    const pinned = packageJson.packageManager?.replace('pnpm@', '')
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
    expect(read(`${COMPOSITE}/action.yml`)).toMatch(
      new RegExp(`^\\s+version: '?${pinned!.replace(/\./g, '\\.')}'?\\s*$`, 'm'),
    )
  })

  it('has no other file install pnpm: no direct pnpm/action-setup or pnpm/setup use', () => {
    const others = githubFiles.filter(path => !path.startsWith(`${COMPOSITE}/`))
    expect(others.length).toBeGreaterThan(3)
    for (const name of others) {
      expect(withoutComments(read(name)), name).not.toMatch(/uses:\s*pnpm\/(?:action-)?setup/)
    }
  })

  it('has every workflow job that runs pnpm call the composite action first', () => {
    let checked = 0
    for (const name of workflowFiles) {
      for (const job of jobs(read(name))) {
        // Only the steps count: a matrix entry such as `build_command: pnpm build:win` comes first.
        const text = withoutComments(job.text.slice(Math.max(0, job.text.search(/^ {4}steps:/m))))
        const firstPnpm = text.search(/(?<![\w/-])pnpm[ \t]+[a-z:-]/)
        const setup = text.search(COMPOSITE_USE)
        if (firstPnpm === -1) {
          continue
        }
        checked += 1
        expect(
          setup,
          `${name} job ${job.name} runs pnpm without the composite action`,
        ).toBeGreaterThan(-1)
        expect(setup, `${name} job ${job.name} sets pnpm up after using it`).toBeLessThan(firstPnpm)
      }
    }
    expect(checked).toBeGreaterThanOrEqual(7)
  })

  it('leaves Node.js to actions/setup-node, and the pnpm store cache to the composite action', () => {
    for (const name of workflowFiles) {
      for (const job of jobs(read(name)).filter(candidate => COMPOSITE_USE.test(candidate.text))) {
        const text = withoutComments(job.text)
        expect(text, `${name} ${job.name}`).toMatch(/uses: actions\/setup-node@/)
        expect(text, `${name} ${job.name}`).not.toMatch(/^\s+cache: pnpm\s*$/m)
      }
    }
  })

  it('does not let a script run start an install: pnpm warns about a stale node_modules', () => {
    expect(read('pnpm-workspace.yaml')).toMatch(/^verifyDepsBeforeRun: warn\s*$/m)
  })
})

// The text after each `pnpm` word up to the end of that command, with `\` continuations and
// folded or literal YAML blocks joined onto one line.
function pnpmCommands(text: string): string[] {
  const joined = text.replace(/\\\r?\n\s*/g, ' ').replace(
    /(run:\s*[>|][-+]?)\r?\n((?:[ \t]+.*(?:\r?\n|$))+)/g,
    (_all, head: string, body: string) =>
      `${head} ${body
        .split(/\r?\n/)
        .map(line => line.trim())
        .join(' ')}\n`,
  )
  const commands: string[] = []
  for (const match of joined.matchAll(/\bpnpm\b([^\n&|;`'"]*)/g)) {
    commands.push(match[1]!)
  }
  return commands
}

// `pnpm [flags] <script> [flags] -- args`: pnpm 12 hands the `--` to the script. exec, dlx and
// pnx pass everything after the command through, so a `--` there belongs to that command.
function passesSeparator(command: string): boolean {
  const tokens = command.trim().split(/\s+/)
  if (tokens.some(token => ['exec', 'dlx', 'pnx', 'x'].includes(token))) {
    return false
  }
  return tokens.includes('--')
}

const scriptNames = Object.keys(packageJson.scripts)

// `['test', '--', …]` and `['run', 'test', '--', …]`, also across lines: an array whose first
// element (after an optional 'run') is a package.json script, followed by a `--` element.
function spawnsWithSeparator(source: string): string[] {
  const found: string[] = []
  for (const match of source.matchAll(
    /\[\s*(?:'run'\s*,\s*)?'([^']+)'((?:\s*,\s*'[^']*')*?)\s*,\s*'--'/g,
  )) {
    if (scriptNames.includes(match[1]!)) {
      found.push(match[0].replace(/\s+/g, ' '))
    }
  }
  return found
}

describe('pnpm 12 argument passing', () => {
  it('recognises the forms it guards against', () => {
    for (const bad of [
      'pnpm test -- --run',
      'pnpm test --run -- --shard=1/2',
      'pnpm -C . test -- --run',
      'pnpm --silent test:coverage -- --run',
      'pnpm run build -- --x',
      'pnpm test \\\n  -- --run',
    ]) {
      expect(pnpmCommands(bad).some(passesSeparator), bad).toBe(true)
    }
    const folded = '        run: >-\n          pnpm test:e2e:web-canvas --\n          a.spec.ts\n'
    expect(pnpmCommands(folded).some(passesSeparator)).toBe(true)
    for (const good of [
      'pnpm test --run --shard=1/2',
      'pnpm exec playwright test -- --grep x',
      'pnpm dlx tool -- x',
    ]) {
      expect(pnpmCommands(good).some(passesSeparator), good).toBe(false)
    }
    expect(spawnsWithSeparator("['run', 'test', '--', '--run']")).toHaveLength(1)
    expect(spawnsWithSeparator("[\n  'test:e2e',\n  '--',\n  file,\n]")).toHaveLength(1)
    expect(spawnsWithSeparator("['test', '--maxWorkers=1', '--', 'x']")).toHaveLength(1)
    expect(spawnsWithSeparator("['ls-files', '-z', '--', 'tests/e2e']")).toHaveLength(0)
  })

  it('has no package.json script that passes `--` through a pnpm script', () => {
    for (const [name, command] of Object.entries(packageJson.scripts)) {
      expect(pnpmCommands(command).filter(passesSeparator), name).toEqual([])
    }
  })

  it('has no workflow command that passes `--` through a pnpm script', () => {
    for (const name of workflowFiles) {
      expect(pnpmCommands(read(name)).filter(passesSeparator), name).toEqual([])
    }
  })

  it('has no documentation that tells a developer to pass `--` through a pnpm script', () => {
    const docs = walk('.', path => path.endsWith('.md') && !path.endsWith('CHANGELOG.md'))
    for (const name of docs) {
      expect(pnpmCommands(read(name)).filter(passesSeparator), name).toEqual([])
    }
  })

  it('has no script, harness or support file that spawns or prints one', () => {
    const sources = ['scripts', 'harness', 'tests/support'].flatMap(directory =>
      walk(directory, path => /\.(?:[cm]?[jt]s|tsx)$/.test(path)),
    )
    expect(sources.length).toBeGreaterThan(50)
    for (const name of sources) {
      const source = read(name)
      expect(pnpmCommands(source).filter(passesSeparator), relative('.', name)).toEqual([])
      expect(spawnsWithSeparator(source), relative('.', name)).toEqual([])
    }
  })
})
