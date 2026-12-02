import { describe, expect, it } from 'vitest'
import {
  CHECK_IDS,
  buildChecks,
  buildTerminalProbe,
  createVerdict,
  explainPreviousReleaseFailure,
  httpFailure,
  isCiEnabled,
  parseArguments,
  resolveCurrentTag,
  runChecks,
  selectPreviousReleaseFromPages,
  withRetry,
  withTimeout,
} from '../../../scripts/lib/packaged-app-smoke.mjs'

const release = (tag: string, extra: Record<string, unknown> = {}) => ({
  tag_name: tag,
  draft: false,
  prerelease: false,
  assets: [
    { name: `OpenCove-${tag.slice(1)}-linux-x86_64.AppImage`, browser_download_url: `u/${tag}` },
  ],
  ...extra,
})
const nightlies = (count: number, offset = 0) =>
  Array.from({ length: count }, (_, index) =>
    release(`v0.5.${offset + index}-nightly.1`, { prerelease: true }),
  )

describe('previous release lookup across pages', () => {
  it('finds a stable release on page 2 behind 100 prereleases', async () => {
    const pages: number[] = []
    const selected = await selectPreviousReleaseFromPages({
      currentTag: 'v0.6.0',
      fetchPage: async page => {
        pages.push(page)
        return page === 1 ? nightlies(100) : [release('v0.5.3'), release('v0.5.2')]
      },
    })
    expect(selected).toMatchObject({ found: true, tag: 'v0.5.3' })
    expect(pages).toEqual([1, 2])
  })

  it('skips the tag being built on page 1 and takes the previous stable on page 2', async () => {
    const selected = await selectPreviousReleaseFromPages({
      currentTag: 'v0.6.0',
      fetchPage: async page =>
        page === 1 ? [release('v0.6.0'), ...nightlies(99)] : [release('v0.5.3')],
    })
    expect(selected).toMatchObject({ found: true, tag: 'v0.5.3' })
  })

  it('does not fetch the next page once a release qualifies', async () => {
    const pages: number[] = []
    await selectPreviousReleaseFromPages({
      currentTag: 'v0.6.0',
      fetchPage: async page => {
        pages.push(page)
        return [release('v0.5.3'), ...nightlies(99)]
      },
    })
    expect(pages).toEqual([1])
  })

  it('reports no artifact, with the reason, only when no page has a stable release', async () => {
    const pages: number[] = []
    const selected = await selectPreviousReleaseFromPages({
      currentTag: 'v0.6.0',
      fetchPage: async page => {
        pages.push(page)
        return page === 1 ? nightlies(100) : nightlies(3)
      },
    })
    expect(selected.found).toBe(false)
    expect(selected.reason).toMatch(/no published stable release/i)
    expect(pages).toEqual([1, 2])
  })

  it('reports no artifact for a repository without releases (a fork)', async () => {
    const selected = await selectPreviousReleaseFromPages({
      currentTag: 'v0.6.0',
      fetchPage: async () => [],
    })
    expect(selected.found).toBe(false)
  })

  it('fails when a page cannot be read, instead of skipping', async () => {
    await expect(
      selectPreviousReleaseFromPages({
        currentTag: 'v0.6.0',
        fetchPage: async page => {
          if (page === 2) {
            throw new Error('listing releases page 2 failed: HTTP 403')
          }
          return nightlies(100)
        },
      }),
    ).rejects.toThrow(/page 2.*403/)
  })

  it('fails instead of skipping when it runs out of pages before the end of the list', async () => {
    await expect(
      selectPreviousReleaseFromPages({
        currentTag: 'v0.6.0',
        maxPages: 3,
        fetchPage: async () => nightlies(100),
      }),
    ).rejects.toThrow(/3 pages/)
  })
})

describe('timeouts and retry', () => {
  const sleeps: number[] = []
  const sleep = async (ms: number) => {
    sleeps.push(ms)
  }
  const options = { pauseMs: 7, sleep }

  it('names the step when a call times out, and aborts it', async () => {
    let aborted = false
    await expect(
      withTimeout('downloading the AppImage', 10, signal => {
        signal.addEventListener('abort', () => (aborted = true))
        return new Promise(() => undefined)
      }),
    ).rejects.toThrow('downloading the AppImage timed out after 10ms')
    expect(aborted).toBe(true)
  })

  it('returns the value of a call that finishes in time', async () => {
    await expect(withTimeout('step', 1000, async () => 42)).resolves.toBe(42)
  })

  it('retries once after a network error, with a pause', async () => {
    sleeps.length = 0
    let calls = 0
    const value = await withRetry(async () => {
      calls += 1
      if (calls === 1) {
        throw new TypeError('fetch failed')
      }
      return 'ok'
    }, options)
    expect(value).toBe('ok')
    expect(calls).toBe(2)
    expect(sleeps).toEqual([7])
  })

  it('retries once after a 5xx and after a timeout', async () => {
    for (const failure of [
      httpFailure('listing releases page 1', 503),
      Object.assign(new Error('x timed out after 1ms'), { name: 'TimeoutError' }),
    ]) {
      let calls = 0
      await withRetry(async () => {
        calls += 1
        if (calls === 1) {
          throw failure
        }
        return 'ok'
      }, options)
      expect(calls).toBe(2)
    }
  })

  it('never retries a 4xx', async () => {
    let calls = 0
    await expect(
      withRetry(async () => {
        calls += 1
        throw httpFailure('listing releases page 1', 404)
      }, options),
    ).rejects.toThrow(/page 1.*HTTP 404/)
    expect(calls).toBe(1)
  })

  it('gives up after one retry and throws the last error', async () => {
    let calls = 0
    await expect(
      withRetry(async () => {
        calls += 1
        throw httpFailure('downloading the AppImage', 500 + calls)
      }, options),
    ).rejects.toThrow('HTTP 502')
    expect(calls).toBe(2)
  })

  it('does not retry an error it does not know to be transient', async () => {
    let calls = 0
    await expect(
      withRetry(async () => {
        calls += 1
        throw new Error('disk full')
      }, options),
    ).rejects.toThrow('disk full')
    expect(calls).toBe(1)
  })
})

describe('check definitions and wiring', () => {
  const probe = buildTerminalProbe({ platform: 'linux', left: 6, right: 7 })
  const setup = (overrides: { failTerminal?: boolean; platform?: string; skip?: string } = {}) => {
    const calls: string[][] = []
    const events: string[] = []
    let spaces = 0
    const deps = {
      platform: overrides.platform ?? 'linux',
      previousRelease: overrides.skip ?? 'auto',
      probe,
      token: 'tok',
      app: {
        launch: async (label: string) => {
          events.push(`launch ${label}`)
        },
        quit: async () => {
          events.push('quit')
        },
      },
      cli: async (args: string[]) => {
        calls.push(args)
        if (overrides.failTerminal && args[2] === 'terminal') {
          throw new Error('terminal.spawn_failed')
        }
        if (args[0] === 'agent') {
          return { lines: [probe.expected] }
        }
        if (args[0] === 'node' && args[1] === 'create') {
          return { node: { id: 'n1' } }
        }
        return args[0] === 'node' && args[1] === 'list'
          ? { nodes: [{ title: 'tok' }] }
          : { ok: true }
      },
      ensureSpace: async () => {
        spaces += 1
        return 'space-1'
      },
      until: async (_what: string, _ms: number, attempt: () => Promise<unknown>) => {
        if (!(await attempt())) {
          throw new Error('condition not met')
        }
      },
      runPreviousRelease: async () => ({ detail: 'previous release opened' }),
    }
    return { deps, calls, events, spaces: () => spaces }
  }

  it('defines the checks in the order of CHECK_IDS with their dependencies', () => {
    const checks = buildChecks(setup().deps)
    expect(checks.map(check => check.id)).toEqual([...CHECK_IDS])
    expect(checks.map(check => check.needs ?? [])).toEqual([
      [],
      ['window'],
      ['window', 'cli'],
      ['window', 'cli'],
      [],
    ])
  })

  it('passes every check on a healthy app', async () => {
    const { deps } = setup()
    const results = await runChecks(buildChecks(deps))
    expect(results.map(result => result.status)).toEqual([
      'passed',
      'passed',
      'passed',
      'passed',
      'passed',
    ])
    expect(createVerdict(results).ok).toBe(true)
  })

  it('keeps persistence passing on a healthy app when terminal failed (it ensures its own space)', async () => {
    const { deps, calls, events, spaces } = setup({ failTerminal: true })
    const results = await runChecks(buildChecks(deps))
    expect(results.map(result => [result.id, result.status])).toEqual([
      ['window', 'passed'],
      ['cli', 'passed'],
      ['terminal', 'failed'],
      ['persistence', 'passed'],
      ['previous-release', 'passed'],
    ])
    expect(results[2]?.detail).toBe('terminal.spawn_failed')
    expect(spaces()).toBe(2)
    expect(calls).toContainEqual([
      'node',
      'create',
      'note',
      '--space',
      'space-1',
      '--title',
      'tok',
      '--text',
      'tok',
    ])
    expect(events).toEqual(['launch the packaged app', 'quit', 'launch the packaged app again'])
  })

  it('skips previous-release with its reason off Linux and when disabled, and runs it otherwise', async () => {
    const run = async (overrides: Parameters<typeof setup>[0]) => {
      const results = await runChecks(buildChecks(setup(overrides).deps))
      return results[4]
    }
    expect(await run({ platform: 'darwin' })).toMatchObject({
      status: 'skipped',
      detail: expect.stringMatching(/Linux only/),
    })
    expect(await run({ platform: 'win32' })).toMatchObject({ status: 'skipped' })
    expect(await run({ skip: 'skip' })).toMatchObject({
      status: 'skipped',
      detail: expect.stringContaining('--previous-release=skip'),
    })
    expect(await run({})).toMatchObject({ status: 'passed', detail: 'previous release opened' })
  })

  it('lets a skip reported by the previous-release step through as a skip', async () => {
    const { deps } = setup()
    deps.runPreviousRelease = async () => ({ skipped: true, detail: 'no stable release' })
    const results = await runChecks(buildChecks(deps))
    expect(results[4]).toEqual({
      id: 'previous-release',
      status: 'skipped',
      detail: 'no stable release',
    })
  })

  it('fails terminal when the probe output never reaches the app', async () => {
    const { deps } = setup()
    deps.cli = async (args: string[]) =>
      args[0] === 'agent' ? { lines: ['nothing'] } : { node: { id: 'n1' } }
    const results = await runChecks(buildChecks(deps))
    expect(results[2]).toMatchObject({ id: 'terminal', status: 'failed' })
  })
})

describe('arguments, CI flag and tag', () => {
  it('reads the three options in both spellings, splitting on the first = only', () => {
    expect(parseArguments([])).toEqual({ dist: 'dist', previousRelease: 'auto', workDir: null })
    expect(parseArguments(['--dist=out=1', '--work-dir', '/w', '--previous-release=skip'])).toEqual(
      { dist: 'out=1', previousRelease: 'skip', workDir: '/w' },
    )
  })

  it('rejects an unknown flag, a bad value and a missing value', () => {
    expect(() => parseArguments(['--nope'])).toThrow(/Unknown argument: --nope/)
    expect(() => parseArguments(['--previous-release=maybe'])).toThrow(/auto or skip/)
    expect(() => parseArguments(['--dist'])).toThrow(/--dist needs a value/)
  })

  it('treats only CI=true and CI=1 as CI', () => {
    expect(isCiEnabled({ CI: 'true' })).toBe(true)
    expect(isCiEnabled({ CI: '1' })).toBe(true)
    for (const value of ['True', 'yes', '0', '', undefined]) {
      expect(isCiEnabled({ CI: value })).toBe(false)
    }
  })

  it('takes the release tag from the environment, else from the package version', () => {
    expect(
      resolveCurrentTag({ env: { OPENCOVE_RELEASE_TAG: 'v1.2.3-nightly.1' }, version: '0.5.3' }),
    ).toBe('v1.2.3-nightly.1')
    expect(resolveCurrentTag({ env: {}, version: '0.5.3' })).toBe('v0.5.3')
  })
})

describe('commands to the previous release', () => {
  it('says the previous release, with its tag, rejected the command', () => {
    const original = new Error('"opencove project add" exited 2: unknown option --name')
    const error = explainPreviousReleaseFailure('v0.5.3', original)
    expect(error.message).toContain('previous release v0.5.3 rejected')
    expect(error.message).toContain('unknown option --name')
    expect(error.message).toMatch(/smoke may need updating/)
    expect(error.cause).toBe(original)
  })
})
