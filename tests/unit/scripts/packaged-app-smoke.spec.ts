import { describe, expect, it } from 'vitest'
import {
  CHECK_IDS,
  assertProfileIsSafeToUse,
  buildTerminalProbe,
  createVerdict,
  parseCliJson,
  planProfile,
  resolveCliInvocation,
  resolvePackagedLayout,
  runChecks,
  selectPreviousRelease,
  windowsInstallerArguments,
} from '../../../scripts/lib/packaged-app-smoke.mjs'

const exists = (...present: string[]) => {
  const set = new Set(present)
  return (path: string) => set.has(path)
}

describe('packaged app layout per OS', () => {
  it('smokes the shipped Linux AppImage, extracted under the install root', () => {
    const layout = resolvePackagedLayout({
      platform: 'linux',
      arch: 'x64',
      distDir: '/repo/dist',
      installRoot: '/tmp/s/install',
      entries: [
        'linux-unpacked',
        'OpenCove-0.5.3-linux-x86_64.AppImage.zsync',
        'OpenCove-0.5.3-linux-arm64.AppImage',
        'OpenCove-0.5.3-linux-x86_64.AppImage',
      ],
    })
    expect(layout).toEqual({
      kind: 'appimage',
      appImagePath: '/repo/dist/OpenCove-0.5.3-linux-x86_64.AppImage',
      extractDir: '/tmp/s/install/appimage',
      executablePath: '/tmp/s/install/appimage/squashfs-root/OpenCove',
      resourcesPath: '/tmp/s/install/appimage/squashfs-root/resources',
    })
  })

  it('fails on Linux without an AppImage, naming what it looked for, even if linux-unpacked exists', () => {
    expect(() =>
      resolvePackagedLayout({
        platform: 'linux',
        arch: 'x64',
        distDir: '/d',
        installRoot: '/i',
        entries: ['linux-unpacked', 'OpenCove-0.5.3-linux-amd64.deb'],
      }),
    ).toThrow(/OpenCove-\*-linux-x86_64\.AppImage.*\/d/s)
  })

  it('throws for a platform it does not know', () => {
    expect(() =>
      resolvePackagedLayout({ platform: 'freebsd', arch: 'x64', distDir: '/d', entries: [] }),
    ).toThrow(/Unsupported platform.*freebsd/)
  })

  it('picks the macOS directory that matches the architecture', () => {
    const entries = ['mac', 'mac-arm64', 'builder-debug.yml']
    const arm = resolvePackagedLayout({ platform: 'darwin', arch: 'arm64', distDir: '/d', entries })
    expect(arm.executablePath).toBe('/d/mac-arm64/OpenCove.app/Contents/MacOS/OpenCove')
    expect(arm.resourcesPath).toBe('/d/mac-arm64/OpenCove.app/Contents/Resources')
    const intel = resolvePackagedLayout({ platform: 'darwin', arch: 'x64', distDir: '/d', entries })
    expect(intel.executablePath).toBe('/d/mac/OpenCove.app/Contents/MacOS/OpenCove')
  })

  it('does not take the x64 macOS directory for an arm64 build', () => {
    expect(() =>
      resolvePackagedLayout({ platform: 'darwin', arch: 'arm64', distDir: '/d', entries: ['mac'] }),
    ).toThrow(/mac-arm64/)
  })

  it('uses the NSIS installer on Windows and the folder it is told to install into', () => {
    const layout = resolvePackagedLayout({
      platform: 'win32',
      arch: 'x64',
      distDir: 'C:\\repo\\dist',
      installRoot: 'C:\\Temp\\smoke',
      entries: [
        'OpenCove-0.5.3-win-x64.exe.blockmap',
        'win-unpacked',
        'OpenCove-Setup.exe',
        'OpenCove-0.5.3-win-x64.exe',
      ],
    })
    expect(layout).toEqual({
      kind: 'installer',
      installerPath: 'C:\\repo\\dist\\OpenCove-0.5.3-win-x64.exe',
      installDir: 'C:\\Temp\\smoke\\OpenCove',
      executablePath: 'C:\\Temp\\smoke\\OpenCove\\OpenCove.exe',
      resourcesPath: 'C:\\Temp\\smoke\\OpenCove\\resources',
    })
  })

  it('never falls back to win-unpacked on Windows: the installer is what ships', () => {
    expect(() =>
      resolvePackagedLayout({
        platform: 'win32',
        arch: 'x64',
        distDir: 'C:\\d',
        installRoot: 'C:\\t',
        entries: ['win-unpacked'],
      }),
    ).toThrow(/installer/i)
  })

  it('passes the NSIS silent switches with /D last and unquoted', () => {
    expect(windowsInstallerArguments('C:\\Temp\\my smoke\\OpenCove')).toEqual([
      '/S',
      '/D=C:\\Temp\\my smoke\\OpenCove',
    ])
    expect(() => windowsInstallerArguments('C:\\Temp\\"x"')).toThrow(/quote/i)
  })
})

describe('bundled CLI invocation', () => {
  it('runs the CLI inside app.asar through ELECTRON_RUN_AS_NODE, as the installed launcher does', () => {
    const invocation = resolveCliInvocation({
      platform: 'linux',
      executablePath: '/r/OpenCove',
      resourcesPath: '/r/resources',
      exists: exists('/r/resources/app.asar'),
    })
    expect(invocation).toEqual({
      command: '/r/OpenCove',
      args: ['/r/resources/app.asar/out/cli/opencove.mjs'],
      env: { ELECTRON_RUN_AS_NODE: '1' },
    })
  })

  it('prefers app.asar when both app.asar and app exist, like resolvePackagedAppRoot', () => {
    const invocation = resolveCliInvocation({
      platform: 'linux',
      executablePath: '/r/OpenCove',
      resourcesPath: '/r/resources',
      exists: exists('/r/resources/app', '/r/resources/app.asar'),
    })
    expect(invocation.args).toEqual(['/r/resources/app.asar/out/cli/opencove.mjs'])
  })

  it('falls back to an unpacked app folder, like resolvePackagedAppRoot', () => {
    const invocation = resolveCliInvocation({
      platform: 'darwin',
      executablePath: '/x/OpenCove',
      resourcesPath: '/x/Resources',
      exists: exists('/x/Resources/app'),
    })
    expect(invocation.args).toEqual(['/x/Resources/app/out/cli/opencove.mjs'])
  })

  it('fails when neither app.asar nor app exists', () => {
    expect(() =>
      resolveCliInvocation({
        platform: 'linux',
        executablePath: '/r/OpenCove',
        resourcesPath: '/r/resources',
        exists: exists(),
      }),
    ).toThrow(/app\.asar/)
  })
})

describe('profile isolation', () => {
  const inherited = {
    PATH: '/usr/bin',
    NODE_ENV: 'test',
    OPENCOVE_TEST_USER_DATA_DIR: '/real',
    OPENCOVE_USER_DATA_DIR: '/real',
    ELECTRON_RUN_AS_NODE: '1',
    HOME: '/home/dev',
    GITHUB_TOKEN: 'ghs_x',
    GH_TOKEN: 'ghp_y',
  }

  it('moves the Linux profile under the scratch root through XDG_CONFIG_HOME', () => {
    const plan = planProfile({ platform: 'linux', root: '/tmp/s', inherited })
    expect(plan.isolated).toBe(true)
    expect(plan.userDataDir).toBe('/tmp/s/config/opencove')
    expect(plan.env['XDG_CONFIG_HOME']).toBe('/tmp/s/config')
    expect(plan.env['HOME']).toBe('/tmp/s/home')
  })

  it('reports that macOS cannot be moved either: Electron reads the passwd home, not HOME', () => {
    const plan = planProfile({
      platform: 'darwin',
      root: '/tmp/s',
      inherited: { ...inherited, HOME: '/Users/runner' },
    })
    expect(plan.isolated).toBe(false)
    expect(plan.userDataDir).toBe('/Users/runner/Library/Application Support/opencove')
    expect(plan.env['HOME']).toBe('/Users/runner')
  })

  it('refuses the shared macOS profile outside CI', () => {
    const plan = planProfile({
      platform: 'darwin',
      root: '/tmp/s',
      inherited: { HOME: '/Users/dev' },
    })
    expect(() => assertProfileIsSafeToUse({ plan, ci: false, profileExists: false })).toThrow(/CI/)
  })

  it('never carries test hooks or a real profile into the packaged app', () => {
    const { env } = planProfile({ platform: 'linux', root: '/tmp/s', inherited })
    expect(env['NODE_ENV']).toBeUndefined()
    expect(env['OPENCOVE_TEST_USER_DATA_DIR']).toBeUndefined()
    expect(env['OPENCOVE_USER_DATA_DIR']).toBeUndefined()
    expect(env['ELECTRON_RUN_AS_NODE']).toBeUndefined()
    expect(env['PATH']).toBe('/usr/bin')
  })

  it('keeps GitHub tokens out of the app, its terminals and the old release', () => {
    for (const platform of ['linux', 'darwin', 'win32'] as const) {
      const { env } = planProfile({
        platform,
        root: '/tmp/s',
        inherited: { ...inherited, APPDATA: 'C:\\a' },
      })
      expect(env['GITHUB_TOKEN']).toBeUndefined()
      expect(env['GH_TOKEN']).toBeUndefined()
    }
  })

  it('throws when HOME (macOS) or APPDATA (Windows) is missing', () => {
    expect(() => planProfile({ platform: 'darwin', root: '/s', inherited: {} })).toThrow(/HOME/)
    expect(() => planProfile({ platform: 'win32', root: 'C:\\s', inherited: {} })).toThrow(
      /APPDATA/,
    )
  })

  it('reports that Windows cannot be moved, because Electron reads the known folder, not APPDATA', () => {
    const plan = planProfile({
      platform: 'win32',
      root: 'C:\\s',
      inherited: { APPDATA: 'C:\\Users\\r\\AppData\\Roaming' },
    })
    expect(plan.isolated).toBe(false)
    expect(plan.userDataDir).toBe('C:\\Users\\r\\AppData\\Roaming\\opencove')
    expect(plan.env['APPDATA']).toBe('C:\\Users\\r\\AppData\\Roaming')
  })

  it('refuses a shared default profile outside CI', () => {
    const plan = planProfile({ platform: 'win32', root: 'C:\\s', inherited: { APPDATA: 'C:\\a' } })
    expect(() => assertProfileIsSafeToUse({ plan, ci: false, profileExists: false })).toThrow(/CI/)
  })

  it('refuses a default profile that already holds data, even in CI', () => {
    const plan = planProfile({ platform: 'win32', root: 'C:\\s', inherited: { APPDATA: 'C:\\a' } })
    expect(() => assertProfileIsSafeToUse({ plan, ci: true, profileExists: true })).toThrow(
      /already exists/,
    )
  })

  it('accepts an isolated profile anywhere and a fresh default profile in CI', () => {
    const isolated = planProfile({ platform: 'linux', root: '/tmp/s', inherited })
    expect(() =>
      assertProfileIsSafeToUse({ plan: isolated, ci: false, profileExists: false }),
    ).not.toThrow()
    const shared = planProfile({
      platform: 'win32',
      root: 'C:\\s',
      inherited: { APPDATA: 'C:\\a' },
    })
    expect(() =>
      assertProfileIsSafeToUse({ plan: shared, ci: true, profileExists: false }),
    ).not.toThrow()
  })
})

describe('terminal probe', () => {
  it('computes the answer in the shell so an echoed command line cannot satisfy it (POSIX)', () => {
    const probe = buildTerminalProbe({ platform: 'linux', left: 6, right: 7 })
    expect(probe.command).toBe('echo OPENCOVE-SMOKE-$((6*7))-END')
    expect(probe.expected).toBe('OPENCOVE-SMOKE-42-END')
    expect(probe.command).not.toContain(probe.expected)
  })

  it('uses PowerShell syntax on Windows, the default shell there', () => {
    const probe = buildTerminalProbe({ platform: 'win32', left: 6, right: 7 })
    expect(probe.command).toBe('echo "OPENCOVE-SMOKE-$(6*7)-END"')
    expect(probe.expected).toBe('OPENCOVE-SMOKE-42-END')
  })
})

describe('CLI output', () => {
  it('parses the JSON value a CLI command prints', () => {
    expect(parseCliJson('{"a":1}\n', 'node create')).toEqual({ a: 1 })
  })

  it('names the command and quotes the output when it is not JSON', () => {
    expect(() => parseCliJson('boom', 'node list')).toThrow(/node list.*boom/s)
  })
})

describe('previous release selection', () => {
  const release = (tag: string, extra: Record<string, unknown> = {}) => ({
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets: [
      {
        name: `OpenCove-${tag.slice(1)}-linux-x86_64.AppImage.zsync`,
        browser_download_url: `z/${tag}`,
      },
      { name: `OpenCove-${tag.slice(1)}-linux-arm64.AppImage`, browser_download_url: `a/${tag}` },
      { name: `OpenCove-${tag.slice(1)}-linux-x86_64.AppImage`, browser_download_url: `u/${tag}` },
      { name: `OpenCove-${tag.slice(1)}-linux-amd64.deb`, browser_download_url: `d/${tag}` },
    ],
    ...extra,
  })

  it('takes the newest published stable release that has a Linux AppImage', () => {
    const selected = selectPreviousRelease({
      releases: [
        release('v0.5.4-nightly.1', { prerelease: true }),
        release('v0.5.9', { draft: true }),
        release('v0.5.3'),
        release('v0.5.2'),
      ],
      currentTag: 'v0.5.4',
    })
    expect(selected).toEqual({
      found: true,
      tag: 'v0.5.3',
      assetName: 'OpenCove-0.5.3-linux-x86_64.AppImage',
      url: 'u/v0.5.3',
    })
  })

  it('skips the tag being built', () => {
    const selected = selectPreviousRelease({
      releases: [release('v0.5.4'), release('v0.5.3')],
      currentTag: 'v0.5.4',
    })
    expect(selected).toMatchObject({ found: true, tag: 'v0.5.3' })
  })

  it('skips a release that carries no Linux AppImage and takes the next', () => {
    const selected = selectPreviousRelease({
      releases: [release('v0.5.3', { assets: [] }), release('v0.5.2')],
      currentTag: 'v0.6.0',
    })
    expect(selected).toMatchObject({ found: true, tag: 'v0.5.2' })
  })

  it('copes with a release that has no assets list', () => {
    const selected = selectPreviousRelease({
      releases: [{ tag_name: 'v0.5.3', draft: false, prerelease: false }, release('v0.5.2')],
      currentTag: 'v0.6.0',
    })
    expect(selected).toMatchObject({ found: true, tag: 'v0.5.2' })
  })

  it('reports no artifact, with the reason, when nothing qualifies (a fork)', () => {
    const selected = selectPreviousRelease({ releases: [], currentTag: 'v0.6.0' })
    expect(selected.found).toBe(false)
    expect(selected.reason).toMatch(/no published stable release/i)
  })
})

describe('check runner and verdict', () => {
  it('runs every check in order and passes when all pass', async () => {
    const order: string[] = []
    const results = await runChecks(
      CHECK_IDS.map(id => ({
        id,
        run: async () => {
          order.push(id)
          return { detail: `${id} fine` }
        },
      })),
    )
    expect(order).toEqual([...CHECK_IDS])
    const verdict = createVerdict(results)
    expect(verdict.ok).toBe(true)
    expect(verdict.message).toMatch(/passed/i)
  })

  it('turns a thrown error into a failed result that names the check', async () => {
    const results = await runChecks([
      {
        id: 'terminal',
        run: async () => {
          throw new Error('node-pty failed to load')
        },
      },
    ])
    expect(results).toEqual([
      { id: 'terminal', status: 'failed', detail: 'node-pty failed to load' },
    ])
  })

  it('does not run the checks that need a running app after the window check fails', async () => {
    const ran: string[] = []
    const results = await runChecks([
      {
        id: 'window',
        run: async () => {
          throw new Error('no window')
        },
      },
      {
        id: 'terminal',
        needs: ['window'],
        run: async () => {
          ran.push('terminal')
          return { detail: '' }
        },
      },
      {
        id: 'previous-release',
        run: async () => {
          ran.push('previous-release')
          return { detail: 'independent' }
        },
      },
    ])
    expect(ran).toEqual(['previous-release'])
    expect(results.map(result => [result.id, result.status])).toEqual([
      ['window', 'failed'],
      ['terminal', 'not-run'],
      ['previous-release', 'passed'],
    ])
  })

  it('keeps a skip a skip: a skipped check without a reason still fails the verdict', async () => {
    const results = await runChecks([
      { id: 'previous-release', run: async () => ({ skipped: true, detail: '' }) },
    ])
    expect(results[0]?.status).toBe('skipped')
    expect(createVerdict(results).ok).toBe(false)
    const withReason = await runChecks([
      { id: 'previous-release', run: async () => ({ skipped: true, detail: 'no stable' }) },
    ])
    expect(createVerdict(withReason).ok).toBe(true)
  })

  it('runs a dependent only after every dependency passed: not after a skip, a not-run or an unknown id', async () => {
    const ran: string[] = []
    const mark = (id: string) => async () => {
      ran.push(id)
      return { detail: '' }
    }
    const results = await runChecks([
      { id: 'a', run: async () => ({ skipped: true, detail: 'because' }) },
      { id: 'b', needs: ['missing'], run: mark('b') },
      { id: 'c', needs: ['a'], run: mark('c') },
      { id: 'd', needs: ['b'], run: mark('d') },
    ])
    expect(ran).toEqual([])
    expect(results.map(result => result.status)).toEqual([
      'skipped',
      'not-run',
      'not-run',
      'not-run',
    ])
    expect(results[2]?.detail).toBe('needs a, which did not pass')
  })

  it('reports each result as it is made', async () => {
    const seen: string[] = []
    await runChecks([{ id: 'x', run: async () => ({ detail: 'ok' }) }], {
      onResult: result => seen.push(`${result.id}:${result.status}`),
    })
    expect(seen).toEqual(['x:passed'])
  })

  it('keeps a thrown non-Error as its text', async () => {
    const results = await runChecks([
      {
        id: 'x',
        run: async () => {
          throw 'plain text'
        },
      },
    ])
    expect(results[0]?.detail).toBe('plain text')
  })

  it('fails the verdict and names each failed check with its detail', () => {
    const verdict = createVerdict([
      { id: 'window', status: 'passed', detail: 'ok' },
      { id: 'terminal', status: 'failed', detail: 'no output within 20s' },
      { id: 'persistence', status: 'not-run', detail: 'needs terminal' },
      { id: 'cli', status: 'failed', detail: 'exit 1' },
    ])
    expect(verdict.ok).toBe(false)
    expect(verdict.message).toContain('terminal')
    expect(verdict.message).toContain('no output within 20s')
    expect(verdict.message).toContain('cli')
    const [headline] = verdict.message.split('\n')
    expect(headline).toBe(
      'Packaged app smoke FAILED: terminal (no output within 20s); persistence (needs terminal); cli (exit 1)',
    )
  })

  it('fails the verdict when a check was never run, even though nothing failed', () => {
    const verdict = createVerdict([
      { id: 'window', status: 'passed', detail: 'ok' },
      { id: 'terminal', status: 'not-run', detail: 'skipped by a bug' },
    ])
    expect(verdict.ok).toBe(false)
  })

  it('lets only an explicit skip with a reason pass, and says so', () => {
    const verdict = createVerdict([
      { id: 'window', status: 'passed', detail: 'ok' },
      { id: 'previous-release', status: 'skipped', detail: 'no published stable release' },
    ])
    expect(verdict.ok).toBe(true)
    expect(verdict.message).toMatch(/previous-release.*skipped.*no published stable release/is)
  })

  it('treats a skip without a reason as a failure, so a skip is never silent', () => {
    const verdict = createVerdict([{ id: 'previous-release', status: 'skipped', detail: '' }])
    expect(verdict.ok).toBe(false)
  })
})
