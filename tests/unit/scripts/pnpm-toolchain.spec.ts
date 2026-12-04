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

// --- pnpm setup in CI -----------------------------------------------------------------------
// The workflow and action files are matched as text, not parsed: the `yaml` package is not a direct
// dependency, and adding it rewrites unrelated lockfile peer suffixes. Each matcher below has a
// fixture test for the form that once slipped past it.

const COMPOSITE = '.github/actions/setup-pnpm'
const COMPOSITE_USE = './.github/actions/setup-pnpm'

const withoutComments = (text: string): string =>
  text.replace(/^[ \t]*#.*$/gm, '').replace(/[ \t]+#[^\n'"]*$/gm, '')

// Every `uses:` value: block or flow mapping, quoted or not, any case of the key.
function usesValues(text: string): string[] {
  const values: string[] = []
  for (const match of withoutComments(text).matchAll(
    /['"]?\buses['"]?[ \t]*:[ \t]*['"]?([^\s'",}]+)/gi,
  )) {
    values.push(match[1]!)
  }
  return values
}

const isPnpmSetupUse = (value: string): boolean => /^pnpm\/(?:action-)?setup(?:@|$)/i.test(value)

// Whether text runs pnpm: `pnpm <word>`, `pnpx`, `npx pnpm@x`, or `pnpm` ending a line or a `\`
// continuation. Step names, descriptions and `uses:` values are not commands.
function runsPnpm(text: string): boolean {
  const commands = withoutComments(text)
    .replace(/^[ \t]*(?:-[ \t]+)?(?:name|description|uses)[ \t]*:.*$/gim, '')
    .replace(/^[ \t]*(?:-[ \t]+)?['"]uses['"].*$/gim, '')
  return /(?<![\w/.@-])(?:pnpm|pnpx)(?:@[\w.-]+)?(?=[ \t]+[\w:@./-]|[ \t]*\\?$|["'`])/m.test(
    commands,
  )
}

function jobsOf(workflow: string): Array<{ name: string; text: string }> {
  const body = workflow.split(/^jobs:[ \t]*(?:#.*)?$/m)[1] ?? ''
  return body
    .split(/\n(?= {2}['"]?[A-Za-z0-9_-]+['"]?:[ \t]*(?:#.*)?$)/m)
    .map(text => ({
      name: text
        .trim()
        .split('\n')[0]!
        .replace(/[ \t]+#.*$/, '')
        .replace(/['":\s]/g, ''),
      text,
    }))
    .filter(job => job.name !== '')
}

// The step texts of one job or composite action, in order.
function stepsOf(text: string): string[] {
  const at = text.search(/^ *steps:[ \t]*$/m)
  if (at === -1) {
    return []
  }
  const rest = text.slice(at).split('\n').slice(1)
  const indent = rest.find(line => /^ *- /.test(line))?.match(/^ */)![0].length ?? 0
  const steps: string[] = []
  for (const line of rest) {
    if (new RegExp(`^ {${indent}}- `).test(line)) {
      steps.push(line)
    } else if (steps.length > 0) {
      steps[steps.length - 1] += `\n${line}`
    }
  }
  return steps
}

const githubFiles = walk('.github', path => /\.ya?ml$/.test(path))
const compositeFiles = githubFiles.filter(path =>
  /^\.github\/actions\/[^/]+\/action\.ya?ml$/.test(path),
)
const compositeRunsPnpm = new Map(
  compositeFiles.map(path => [`./${path.replace(/\/action\.ya?ml$/, '')}`, runsPnpm(read(path))]),
)

// A job's problems with pnpm setup, as messages; empty when the job is fine.
function setupProblems(jobText: string): string[] {
  const steps = stepsOf(jobText)
  const isSetup = (step: string) =>
    usesValues(step).some(value => value === COMPOSITE_USE || isPnpmSetupUse(value))
  const usesPnpm = (step: string) =>
    runsPnpm(step) ||
    usesValues(step).some(value => compositeRunsPnpm.get(value.replace(/\/$/, '')) === true)
  const setup = steps.findIndex(isSetup)
  const first = steps.findIndex(step => !isSetup(step) && usesPnpm(step))
  const checkout = steps.findIndex(step =>
    usesValues(step).some(value => /^actions\/checkout@/i.test(value)),
  )
  const problems: string[] = []
  if (first !== -1 && setup === -1) {
    problems.push('runs pnpm without setting it up')
  }
  if (first !== -1 && setup > first) {
    problems.push('sets pnpm up after using it')
  }
  if (setup !== -1 && (checkout === -1 || checkout > setup)) {
    problems.push('sets pnpm up before actions/checkout')
  }
  return problems
}

// The value of `key:` inside a step, without surrounding quotes or a trailing comment.
function stepWith(step: string, key: string): string | undefined {
  const raw = step.match(new RegExp(`^[ \\t]+['"]?${key}['"]?[ \\t]*:[ \\t]*(.*)$`, 'mi'))?.[1]
  if (raw === undefined) {
    return undefined
  }
  const value = raw.replace(/[ \t]+#.*$/, '').trim()
  return value.replace(/^(['"])(.*)\1$/, '$2')
}

describe('pnpm setup matchers (fixtures for forms that slipped past them)', () => {
  it('finds a direct pnpm setup use however it is written', () => {
    for (const line of [
      '- uses: pnpm/action-setup@v6',
      '- uses: "pnpm/action-setup@v6"',
      "- uses: 'pnpm/setup@v3'",
      '- USES: PNPM/Action-Setup@v6',
      '- { uses: pnpm/action-setup@v6 }',
      '- "uses": pnpm/setup@v3 # note',
    ]) {
      expect(usesValues(line).some(isPnpmSetupUse), line).toBe(true)
    }
    expect(usesValues('- uses: ./.github/actions/setup-pnpm').some(isPnpmSetupUse)).toBe(false)
  })

  it('recognises a command that runs pnpm', () => {
    for (const run of [
      'run: pnpm install',
      'run: npx pnpm@12.26.0 install',
      'run: npx -y pnpm@12.26.0 why yaml',
      'run: pnpx vitest',
      'run: |\n  echo hi\n  pnpm',
      'run: pnpm \\\n  install',
    ]) {
      expect(runsPnpm(run), run).toBe(true)
    }
    for (const text of [
      '- name: Install pnpm',
      '- uses: ./.github/actions/setup-pnpm',
      '# pnpm install',
    ]) {
      expect(runsPnpm(text), text).toBe(false)
    }
  })

  it('splits jobs whose key carries a comment or quotes', () => {
    const workflow =
      "jobs:\n  a: # note\n    steps: []\n  'b':\n    steps: []\n  c:\n    steps: []\n"
    expect(jobsOf(workflow).map(job => job.name)).toEqual(['a', 'b', 'c'])
  })

  it('reads setup order, the checkout and composites that run pnpm', () => {
    const checkout = '      - uses: actions/checkout@v7\n'
    const setup = `      - uses: ${COMPOSITE_USE}\n`
    const install = '      - run: pnpm install\n'
    const job = (...steps: string[]) => `    steps:\n${steps.join('')}`
    expect(setupProblems(job(checkout, setup, install))).toEqual([])
    expect(setupProblems(job(checkout, install))).toEqual(['runs pnpm without setting it up'])
    expect(setupProblems(job(checkout, install, setup))).toEqual(['sets pnpm up after using it'])
    expect(setupProblems(job(setup, checkout, install))).toEqual([
      'sets pnpm up before actions/checkout',
    ])
    expect(
      setupProblems(job(checkout, setup, install.replace('pnpm install', 'npx pnpm@12 install'))),
    ).toEqual([])
    expect(setupProblems(job(checkout, '      - run: npx pnpm@12 install\n'))).toEqual([
      'runs pnpm without setting it up',
    ])
    expect(
      setupProblems(
        job(checkout, '      - uses: ./.github/actions/install-playwright-browsers\n', setup),
      ),
    ).toEqual(['sets pnpm up after using it'])
  })

  it('reads a quoted cache: pnpm and quoted with-values', () => {
    expect(/^\s+cache\s*:\s*['"]?pnpm['"]?\s*$/im.test('  cache: "pnpm"')).toBe(true)
    expect(stepWith("      save-cache: 'true' # why", 'save-cache')).toBe('true')
    expect(stepWith('      "version": 12.26.0', 'version')).toBe('12.26.0')
  })
})

describe('pnpm setup in CI', () => {
  // Every workflow job that runs pnpm: all of them call the composite, except the release build.
  const EXPECTED_PNPM_JOBS = [
    'ci.yml:ci-macos',
    'ci.yml:ci-ubuntu',
    'ci.yml:e2e-ubuntu',
    'ci.yml:macos-platform',
    'ci.yml:platform-e2e-windows',
    'ci.yml:unit-ubuntu',
    'ci.yml:web-canvas-continuity-ubuntu',
    'release.yml:build',
  ]
  // The one job that sets pnpm up without the composite (it may build a ref older than the action).
  const DIRECT_JOB = 'release.yml:build'
  // The jobs that save the pnpm store: one per OS, on main only.
  const EXPECTED_SAVE_JOBS = ['ci.yml:ci-macos', 'ci.yml:ci-ubuntu', 'ci.yml:platform-e2e-windows']

  const allJobs = workflowFiles.flatMap(name =>
    jobsOf(read(name)).map(job => ({ id: `${name.replace(/^.*\//, '')}:${job.name}`, ...job })),
  )
  const composite = read(`${COMPOSITE}/action.yml`)
  const compositeStep = stepsOf(composite)[0]!

  it('puts pnpm itself in one composite action, from pnpm/setup, with no runtime install', () => {
    expect(usesValues(composite)).toContain('pnpm/setup@v3')
    expect(stepWith(compositeStep, 'install')).toBe('false')
    expect(stepWith(compositeStep, 'cache')).toBe('true')
    // .nvmrc would otherwise make pnpm/setup install Node.js; actions/setup-node owns Node.js.
    expect(stepWith(compositeStep, 'node-version-file')).toBe('false')
    expect(withoutComments(composite)).not.toMatch(/^\s+runtime:/m)
    expect(withoutComments(composite)).not.toMatch(/\bnpm install|\bnpx /)
  })

  it('pins the same exact pnpm in the composite action as in packageManager', () => {
    const pinned = packageJson.packageManager?.replace('pnpm@', '')
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/)
    expect(stepWith(compositeStep, 'version')).toBe(pinned)
  })

  it('allows the release build as the only direct pnpm/setup use, with the composite inputs', () => {
    const direct: string[] = []
    for (const name of githubFiles.filter(path => !path.startsWith(`${COMPOSITE}/`))) {
      const file = name.replace(/^.*\//, '')
      for (const job of jobsOf(read(name)).filter(candidate => candidate.text.includes('pnpm'))) {
        if (stepsOf(job.text).some(step => usesValues(step).some(isPnpmSetupUse))) {
          direct.push(`${file}:${job.name}`)
        }
      }
      // A direct use anywhere else, outside a parsed job (a composite action, a stray step).
      if (!name.startsWith('.github/workflows/')) {
        expect(usesValues(read(name)).filter(isPnpmSetupUse), name).toEqual([])
      }
    }
    expect(direct).toEqual([DIRECT_JOB])
    const release = jobsOf(read('.github/workflows/release.yml')).find(job => job.name === 'build')!
    const step = stepsOf(release.text).find(candidate =>
      usesValues(candidate).some(isPnpmSetupUse),
    )!
    expect(usesValues(step)).toContain('pnpm/setup@v3')
    for (const key of ['version', 'install', 'node-version-file']) {
      expect(stepWith(step, key), key).toBe(stepWith(compositeStep, key))
    }
    expect(stepWith(step, 'cache')).toBe('false')
  })

  it('has exactly the expected jobs run pnpm, each setting it up first, after checkout', () => {
    const running = allJobs
      .filter(job =>
        stepsOf(job.text).some(
          step =>
            runsPnpm(step) || usesValues(step).some(value => compositeRunsPnpm.get(value) === true),
        ),
      )
      .map(job => job.id)
      .sort()
    expect(running).toEqual(EXPECTED_PNPM_JOBS)
    for (const job of allJobs.filter(candidate => running.includes(candidate.id))) {
      expect(setupProblems(job.text), job.id).toEqual([])
      const viaComposite = stepsOf(job.text).some(step => usesValues(step).includes(COMPOSITE_USE))
      expect(viaComposite, job.id).toBe(job.id !== DIRECT_JOB)
    }
  })

  it('has no composite action that runs pnpm without a setup-pnpm step ahead of it in its callers', () => {
    expect(compositeFiles.length).toBeGreaterThanOrEqual(2)
    expect([...compositeRunsPnpm].filter(([, runs]) => runs).map(([path]) => path)).toContain(
      './.github/actions/install-playwright-browsers',
    )
  })

  it('leaves Node.js to actions/setup-node, and the pnpm store cache to the composite action', () => {
    for (const job of allJobs.filter(candidate =>
      stepsOf(candidate.text).some(step => usesValues(step).includes(COMPOSITE_USE)),
    )) {
      const text = withoutComments(job.text)
      expect(text, job.id).toMatch(/uses: actions\/setup-node@/)
      expect(text, job.id).not.toMatch(/^\s+['"]?cache['"]?\s*:\s*['"]?pnpm['"]?\s*$/im)
    }
  })

  it('saves the pnpm store from one job per OS, on main only, and nowhere by default', () => {
    expect(stepWith(composite.slice(composite.indexOf('save-cache:')), 'default')).toBe('false')
    expect(stepWith(compositeStep, 'save-cache')).toBe('${{ inputs.save-cache }}')
    const saving: string[] = []
    for (const job of allJobs) {
      for (const step of stepsOf(job.text).filter(candidate =>
        usesValues(candidate).includes(COMPOSITE_USE),
      )) {
        const value = stepWith(step, 'save-cache')
        if (value !== undefined) {
          saving.push(job.id)
          expect(value, job.id).toContain("github.ref == 'refs/heads/main'")
        }
      }
    }
    expect(saving.sort()).toEqual(EXPECTED_SAVE_JOBS)
    const macos = allJobs.find(job => job.id === 'ci.yml:ci-macos')!
    expect(
      stepWith(stepsOf(macos.text).find(step => step.includes(COMPOSITE_USE))!, 'save-cache'),
    ).toContain('matrix.shard == 1')
  })

  it('does not let a script run start an install: pnpm warns about a stale node_modules', () => {
    expect(read('pnpm-workspace.yaml')).toMatch(/^verifyDepsBeforeRun: warn\s*$/m)
  })

  it('lets Dependabot see the composite actions', () => {
    expect(read('.github/dependabot.yml')).toMatch(
      /package-ecosystem: 'github-actions'[\s\S]*?directories:\s*\n\s*- '\/'\s*\n\s*- '\/\.github\/actions\/\*'/,
    )
  })

  it('names pnpm.exe or pnpm.cmd only in the pnpm command helper', () => {
    const sources = walk('scripts', path => /\.[cm]?[jt]s$/.test(path)).filter(
      path => path !== join('scripts', 'lib', 'pnpm-command.mjs'),
    )
    expect(sources.length).toBeGreaterThan(50)
    for (const name of sources) {
      expect(read(name), name).not.toMatch(/pnpm\.(?:cmd|exe)/)
    }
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
