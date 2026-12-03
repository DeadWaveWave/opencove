import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenTarget } from '../../../src/shared/contracts/dto'
import { restorePlatform } from '../../support/workspacePathOpeners.testUtils'

type SpawnOutcome = { error: string } | 'spawned'

function setPlatform(platform: string) {
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
}

function target(overrides: Partial<OpenTarget> = {}): OpenTarget {
  return {
    id: 't1',
    name: 'Rider',
    program: '/opt/rider/bin/rider.sh',
    args: [],
    enabled: true,
    ...overrides,
  }
}

async function loadRunner(
  platform: string,
  options: {
    directoryNames?: string[]
    spawnOutcome?: SpawnOutcome
    /** The PATH variable the runner sees, and the files that exist in it. */
    pathVariable?: string
    existingFiles?: string[]
    macApplications?: string[]
    readdirNeverResolves?: boolean
  } = {},
) {
  setPlatform(platform)

  const spawn = vi.fn(() => {
    const child = new EventEmitter() as EventEmitter & { unref: ReturnType<typeof vi.fn> }
    child.unref = vi.fn()
    const outcome = options.spawnOutcome ?? 'spawned'
    queueMicrotask(() => {
      if (outcome === 'spawned') {
        child.emit('spawn')
        return
      }
      child.emit('error', Object.assign(new Error('boom'), { code: outcome.error }))
    })
    return child
  })
  const execFile = vi.fn(
    (
      file: string,
      args: string[],
      callback: (error: Error | null, stdout?: string, stderr?: string) => void,
    ) => {
      if (file === 'open') {
        callback(new Error('open must be called by its absolute path'))
        return
      }
      if (file === '/usr/bin/open' && args[0] === '-Ra') {
        if ((options.macApplications ?? []).includes(args[1])) {
          callback(null, '', '')
          return
        }
        callback(new Error('not found'))
        return
      }
      if (file === '/usr/bin/open') {
        callback(null, '', '')
        return
      }
      callback(new Error(`Command not found: ${args[0]}`))
    },
  )
  const readdir = vi.fn(async () =>
    options.readdirNeverResolves
      ? await new Promise<string[]>(() => undefined)
      : (options.directoryNames ?? []),
  )
  const stat = vi.fn(async () => {
    throw new Error('stat must not be used on win32')
  })
  const access = vi.fn(async () => {
    throw new Error('access must not be used on win32')
  })

  vi.doMock('node:child_process', () => ({ execFile, spawn, default: { execFile, spawn } }))
  vi.doMock('node:fs/promises', async importOriginal => {
    const original = await importOriginal<typeof import('node:fs/promises')>()
    return {
      ...original,
      readdir,
      stat,
      access,
      default: { ...original, readdir, stat, access },
    }
  })
  vi.doMock('electron', () => ({ shell: { openPath: vi.fn(async () => '') } }))

  const runner =
    await import('../../../src/contexts/workspace/infrastructure/openers/customOpenTargetRunner')
  const environment = {
    platform: platform as NodeJS.Platform,
    env: { PATH: options.pathVariable ?? '' },
    isFile: async (path: string) => (options.existingFiles ?? []).includes(path),
  }
  const runOpenTarget = (
    openTarget: OpenTarget,
    context: Parameters<typeof runner.runOpenTarget>[1],
    overrides: Partial<typeof environment> = {},
  ) => runner.runOpenTarget(openTarget, context, { ...environment, ...overrides })
  return { ...runner, runOpenTarget, spawn, execFile, readdir, stat, access }
}

describe('custom open target runner', () => {
  const originalPlatform = process.platform

  afterEach(() => {
    vi.useRealTimers()
    restorePlatform(originalPlatform)
  })

  describe('Windows', () => {
    const riderExe = 'C:\\Program Files\\JetBrains\\JetBrains Rider 2025.3.2\\bin\\rider64.exe'

    it('spawns a .exe directly with one argv element per argument and no shell', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32', {
        directoryNames: ['App.sln'],
      })

      await runOpenTarget(target({ program: riderExe, args: ['--line', '1', '{match:*.sln}'] }), {
        path: 'C:\\work\\app',
        projectRoot: 'C:\\work',
      })

      expect(spawn).toHaveBeenCalledTimes(1)
      expect(spawn).toHaveBeenCalledWith(
        riderExe,
        ['--line', '1', 'C:\\work\\app\\App.sln'],
        expect.objectContaining({
          detached: true,
          stdio: 'ignore',
          shell: false,
          cwd: 'C:\\work\\app',
        }),
      )
    })

    it('resolves a bare program name on PATH itself, not through cmd.exe', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32', {
        pathVariable: 'C:\\Tools;C:\\Apps',
        existingFiles: ['C:\\Apps\\rider64.exe'],
      })

      await runOpenTarget(target({ program: 'rider64.exe', args: ['{path}'] }), {
        path: 'C:\\work\\app',
      })

      expect(spawn).toHaveBeenCalledWith(
        'C:\\Apps\\rider64.exe',
        ['C:\\work\\app'],
        expect.objectContaining({ shell: false }),
      )
    })

    it('does not stat an App Execution Alias: the spawn result is the check', async () => {
      const alias = 'C:\\Users\\dev\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe'
      const { runOpenTarget, spawn, stat, access } = await loadRunner('win32')

      await runOpenTarget(target({ program: alias, args: ['-d', '{path}'] }), {
        path: 'C:\\work',
      })

      expect(spawn).toHaveBeenCalledWith(alias, ['-d', 'C:\\work'], expect.anything())
      expect(stat).not.toHaveBeenCalled()
      expect(access).not.toHaveBeenCalled()
    })

    it.each([
      'C:\\tools\\code.cmd',
      'C:\\tools\\build.BAT',
      'C:\\tools\\run.ps1',
      'C:\\tools\\x.vbs',
      'C:\\tools\\x.lnk',
      'code.cmd',
      'ab:c',
      'code:stream',
    ])('refuses %s and says to use the .exe', async program => {
      const { runOpenTarget, spawn, execFile } = await loadRunner('win32')

      await expect(runOpenTarget(target({ program }), { path: 'C:\\work' })).rejects.toMatchObject({
        code: 'workspace.open_target_failed',
        params: { reason: 'unsupported_program' },
      })
      expect(spawn).not.toHaveBeenCalled()
      expect(execFile).not.toHaveBeenCalled()
    })

    it('accepts .com programs', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32')
      await runOpenTarget(target({ program: 'C:\\tools\\x.COM' }), { path: 'C:\\work' })
      expect(spawn).toHaveBeenCalledTimes(1)
    })

    it('passes a folder with shell metacharacters as exactly one element', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32')
      const hostile = 'C:\\work\\a&calc %PATH% "x" ^y'

      await runOpenTarget(target({ program: riderExe, args: ['{path}'] }), { path: hostile })

      expect(spawn).toHaveBeenCalledWith(riderExe, [hostile], expect.anything())
    })
  })

  describe('macOS', () => {
    it('opens a .app bundle with open -a and passes the arguments as documents', async () => {
      const { runOpenTarget, execFile, spawn } = await loadRunner('darwin')

      await runOpenTarget(target({ program: '/Applications/Rider.app', args: ['{path}'] }), {
        path: '/Users/dev/app',
      })

      expect(execFile).toHaveBeenCalledWith(
        '/usr/bin/open',
        ['-a', '/Applications/Rider.app', '/Users/dev/app'],
        expect.any(Function),
      )
      expect(spawn).not.toHaveBeenCalled()
    })

    it('spawns a binary path directly', async () => {
      const { runOpenTarget, spawn } = await loadRunner('darwin')

      await runOpenTarget(target({ program: '/usr/local/bin/code', args: ['{path}'] }), {
        path: '/Users/dev/app',
      })

      expect(spawn).toHaveBeenCalledWith(
        '/usr/local/bin/code',
        ['/Users/dev/app'],
        expect.objectContaining({ shell: false, cwd: '/Users/dev/app' }),
      )
    })

    it('tries a bare name as a PATH command first', async () => {
      const { runOpenTarget, spawn, execFile } = await loadRunner('darwin', {
        pathVariable: '/usr/local/bin:/usr/bin',
        existingFiles: ['/usr/local/bin/code'],
        macApplications: ['code'],
      })

      await runOpenTarget(target({ program: 'code' }), { path: '/p' })

      expect(spawn).toHaveBeenCalledWith('/usr/local/bin/code', ['/p'], expect.anything())
      expect(execFile).not.toHaveBeenCalled()
    })

    it('then falls back to open -a for a bare application name', async () => {
      const { runOpenTarget, spawn, execFile } = await loadRunner('darwin', {
        macApplications: ['Rider'],
      })

      await runOpenTarget(target({ program: 'Rider' }), { path: '/p' })

      expect(spawn).not.toHaveBeenCalled()
      expect(execFile).toHaveBeenCalledWith(
        '/usr/bin/open',
        ['-a', 'Rider', '/p'],
        expect.any(Function),
      )
    })

    it('reports a bare name that is neither a command nor an application', async () => {
      const { runOpenTarget, spawn } = await loadRunner('darwin')

      await expect(
        runOpenTarget(target({ program: 'Nope' }), { path: '/p' }),
      ).rejects.toMatchObject({
        code: 'workspace.open_target_failed',
        params: { reason: 'program_not_found' },
      })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('reports a .app that open cannot find', async () => {
      const { runOpenTarget, execFile } = await loadRunner('darwin')
      execFile.mockImplementationOnce((_file, _args, callback) => {
        callback(
          Object.assign(new Error('exit 1'), {
            stderr: "Unable to find application named 'Gone'",
          }),
        )
      })

      await expect(
        runOpenTarget(target({ program: '/Applications/Gone.app' }), { path: '/p' }),
      ).rejects.toMatchObject({ params: { reason: 'program_not_found' } })
    })
  })

  describe('Linux', () => {
    it('spawns an absolute path directly', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux')

      await runOpenTarget(target({ args: ['--open', '{path}'] }), { path: '/home/dev/app' })

      expect(spawn).toHaveBeenCalledWith(
        '/opt/rider/bin/rider.sh',
        ['--open', '/home/dev/app'],
        expect.objectContaining({
          detached: true,
          stdio: 'ignore',
          shell: false,
          cwd: '/home/dev/app',
        }),
      )
    })

    it('spawns a PATH command by name', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        pathVariable: '/usr/local/bin:/usr/bin',
        existingFiles: ['/usr/bin/code'],
      })

      await runOpenTarget(target({ program: 'code', args: ['{path}'] }), { path: '/p' })

      expect(spawn).toHaveBeenCalledWith('/usr/bin/code', ['/p'], expect.anything())
    })

    it.each([
      ['/home/dev/a&b', 'one'],
      ['/home/dev/$(id)', 'two'],
      ['/home/dev/a b/"x"', 'three'],
      ['/home/dev/--evil', 'four'],
      ['/home/dev/`id`;rm -rf', 'five'],
    ])('passes the folder %s as exactly one element', async hostile => {
      const { runOpenTarget, spawn } = await loadRunner('linux')

      await runOpenTarget(target({ args: ['{path}', '--root={projectRoot}'] }), {
        path: hostile,
        projectRoot: hostile,
      })

      expect(spawn).toHaveBeenCalledWith(
        '/opt/rider/bin/rider.sh',
        [hostile, `--root=${hostile}`],
        expect.objectContaining({ shell: false }),
      )
    })
  })

  describe('errors', () => {
    it.each([
      ['ENOENT', 'program_not_found'],
      ['EACCES', 'permission_denied'],
      ['EPERM', 'permission_denied'],
      ['EMFILE', 'start_failed'],
    ])('maps the spawn error %s to %s', async (code, reason) => {
      const { runOpenTarget } = await loadRunner('linux', { spawnOutcome: { error: code } })

      await expect(runOpenTarget(target(), { path: '/p' })).rejects.toMatchObject({
        code: 'workspace.open_target_failed',
        params: { reason },
      })
    })

    it('never puts argument values or paths into the error', async () => {
      const { runOpenTarget } = await loadRunner('linux', { spawnOutcome: { error: 'ENOENT' } })

      const error = await runOpenTarget(target({ args: ['{path}', 'secret-token-123'] }), {
        path: '/home/dev/private-project',
      }).catch((caught: unknown) => caught as Error & { debugMessage?: string })

      const serialized = JSON.stringify({
        message: (error as Error).message,
        debug: (error as { debugMessage?: string }).debugMessage,
        params: (error as { params?: unknown }).params,
      })
      expect(serialized).not.toContain('secret-token-123')
      expect(serialized).not.toContain('private-project')
    })
  })

  describe('{match:}', () => {
    it('refuses without spawning when nothing matches', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', { directoryNames: ['a.txt'] })

      await expect(
        runOpenTarget(target({ args: ['{match:*.sln}'] }), { path: '/work/app' }),
      ).rejects.toMatchObject({
        code: 'workspace.open_target_failed',
        params: { reason: 'no_match' },
      })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('uses the one match', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        directoryNames: ['a.txt', 'App.sln'],
      })

      await runOpenTarget(target({ args: ['{match:*.sln}'] }), { path: '/work/app' })

      expect(spawn).toHaveBeenCalledWith(
        '/opt/rider/bin/rider.sh',
        ['/work/app/App.sln'],
        expect.anything(),
      )
    })

    it('uses the first of several in case-insensitive name order', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        directoryNames: ['b.sln', 'C.sln', 'A.SLN'],
      })

      await runOpenTarget(target({ args: ['{match:*.sln}'] }), { path: '/work/app' })

      expect(spawn).toHaveBeenCalledWith(
        '/opt/rider/bin/rider.sh',
        ['/work/app/A.SLN'],
        expect.anything(),
      )
    })

    it('reads the folder once, not recursively', async () => {
      const { runOpenTarget, readdir } = await loadRunner('linux', { directoryNames: ['A.sln'] })

      await runOpenTarget(target({ args: ['{match:*.sln}', '{match:*.sln}', '{match:A.*}'] }), {
        path: '/work/app',
      })

      expect(readdir).toHaveBeenCalledTimes(1)
    })

    it('treats a folder listing that takes more than a second as no match', async () => {
      vi.useFakeTimers()
      const { runOpenTarget, spawn } = await loadRunner('linux', { readdirNeverResolves: true })

      const run = runOpenTarget(target({ args: ['{match:*.sln}'] }), { path: '/work/app' })
      const assertion = expect(run).rejects.toMatchObject({ params: { reason: 'no_match' } })
      await vi.advanceTimersByTimeAsync(1100)
      await assertion
      expect(spawn).not.toHaveBeenCalled()
    })

    it('does not read the folder when no argument uses {match:}', async () => {
      const { runOpenTarget, readdir } = await loadRunner('linux')
      await runOpenTarget(target({ args: ['{path}'] }), { path: '/work/app' })
      expect(readdir).not.toHaveBeenCalled()
    })
  })

  describe('listing', () => {
    it('lists enabled targets after their order, with the custom id', async () => {
      const { listCustomPathOpeners } = await loadRunner('linux')

      const openers = await listCustomPathOpeners(
        [
          target({ id: 'one', name: 'One' }),
          target({ id: 'off', name: 'Off', enabled: false }),
          target({ id: 'two', name: 'Two', program: 'does-not-exist' }),
        ],
        { path: '/p' },
      )

      expect(openers).toEqual([
        { id: 'custom:one', label: 'One', kind: 'custom' },
        { id: 'custom:two', label: 'Two', kind: 'custom' },
      ])
    })

    it('shows a {match:} target only in a folder with a match', async () => {
      const targets = [target({ id: 'sln', name: 'Rider', args: ['{match:*.sln}'] })]

      const withMatch = await loadRunner('linux', { directoryNames: ['App.sln'] })
      expect(await withMatch.listCustomPathOpeners(targets, { path: '/p' })).toEqual([
        { id: 'custom:sln', label: 'Rider', kind: 'custom' },
      ])

      vi.resetModules()
      const without = await loadRunner('linux', { directoryNames: ['App.txt'] })
      expect(await without.listCustomPathOpeners(targets, { path: '/p' })).toEqual([])
    })
  })

  describe('program resolution (nothing is looked up in the opened folder)', () => {
    it('never runs a planted <folder>/code on POSIX', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        pathVariable: '/usr/local/bin:/usr/bin',
        existingFiles: ['/work/app/code'],
      })

      await expect(
        runOpenTarget(target({ program: 'code' }), { path: '/work/app' }),
      ).rejects.toMatchObject({ params: { reason: 'program_not_found' } })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('never runs a planted <folder>\\code.exe on Windows', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32', {
        pathVariable: 'C:\\Tools',
        existingFiles: ['C:\\work\\app\\code.exe', 'C:\\work\\app\\code.com'],
      })

      await expect(
        runOpenTarget(target({ program: 'code' }), { path: 'C:\\work\\app' }),
      ).rejects.toMatchObject({ params: { reason: 'program_not_found' } })
      await expect(
        runOpenTarget(target({ program: 'code.exe' }), { path: 'C:\\work\\app' }),
      ).rejects.toMatchObject({ params: { reason: 'program_not_found' } })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('skips empty and relative PATH entries and never asks about the folder', async () => {
      const isFile = vi.fn(async () => true)
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        pathVariable: ':.:bin:./x::/opt/tools',
      })

      await runOpenTarget(target({ program: 'code' }), { path: '/work/app' }, { isFile })

      expect(isFile).toHaveBeenCalledTimes(1)
      expect(isFile).toHaveBeenCalledWith('/opt/tools/code')
      expect(spawn).toHaveBeenCalledWith('/opt/tools/code', expect.anything(), expect.anything())
    })

    it('uses the absolute path it found, with the opened folder as the working directory', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux', {
        pathVariable: '/usr/bin',
        existingFiles: ['/usr/bin/code'],
      })

      await runOpenTarget(target({ program: 'code' }), { path: '/work/app' })

      expect(spawn).toHaveBeenCalledWith(
        '/usr/bin/code',
        ['/work/app'],
        expect.objectContaining({ cwd: '/work/app' }),
      )
    })

    it.each([
      ['linux', 'bin/tool.sh'],
      ['linux', './tool'],
      ['linux', '../tool'],
      ['linux', '~/bin/tool'],
      ['darwin', 'tools/Rider.app'],
      ['win32', 'bin\\tool.exe'],
      ['win32', '.\\tool.exe'],
    ])('refuses the relative path %s on %s without running anything', async (platform, program) => {
      const { runOpenTarget, spawn, execFile } = await loadRunner(platform, {
        pathVariable: '/usr/bin',
        existingFiles: ['/work/app/bin/tool.sh', '/work/app/tool'],
      })

      await expect(runOpenTarget(target({ program }), { path: '/work/app' })).rejects.toMatchObject(
        { code: 'workspace.open_target_failed', params: { reason: 'relative_program' } },
      )
      expect(spawn).not.toHaveBeenCalled()
      expect(execFile).not.toHaveBeenCalled()
    })

    it('Windows: a bare name tries .exe before .com, directory by directory', async () => {
      const both = await loadRunner('win32', {
        pathVariable: 'C:\\Tools',
        existingFiles: ['C:\\Tools\\code.com', 'C:\\Tools\\code.exe'],
      })
      await both.runOpenTarget(target({ program: 'code' }), { path: 'C:\\w' })
      expect(both.spawn).toHaveBeenCalledWith(
        'C:\\Tools\\code.exe',
        expect.anything(),
        expect.anything(),
      )

      vi.resetModules()
      const onlyCom = await loadRunner('win32', {
        pathVariable: 'C:\\Tools;C:\\Apps',
        existingFiles: ['C:\\Tools\\code.com', 'C:\\Apps\\code.exe'],
      })
      await onlyCom.runOpenTarget(target({ program: 'code' }), { path: 'C:\\w' })
      expect(onlyCom.spawn).toHaveBeenCalledWith(
        'C:\\Tools\\code.com',
        expect.anything(),
        expect.anything(),
      )
    })

    it('Windows: a bare name that is on PATH only as .cmd is "not found", never run', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32', {
        pathVariable: 'C:\\Tools',
        existingFiles: ['C:\\Tools\\code.cmd', 'C:\\Tools\\code.bat'],
      })

      await expect(
        runOpenTarget(target({ program: 'code' }), { path: 'C:\\w' }),
      ).rejects.toMatchObject({ params: { reason: 'program_not_found' } })
      expect(spawn).not.toHaveBeenCalled()
    })

    it('Windows: reads PATH whatever the case of the variable name', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32', {
        existingFiles: ['C:\\Tools\\code.exe'],
      })

      await runOpenTarget(
        target({ program: 'code' }),
        { path: 'C:\\w' },
        { env: { Path: 'C:\\Tools' } },
      )

      expect(spawn).toHaveBeenCalledWith(
        'C:\\Tools\\code.exe',
        expect.anything(),
        expect.anything(),
      )
    })
  })

  describe('macOS details', () => {
    it.each(['/Applications/Rider.app/', '/Applications/Rider.APP', 'Rider.app/'])(
      'opens %s with open -a, as an application bundle',
      async program => {
        const { runOpenTarget, execFile, spawn } = await loadRunner('darwin')

        await runOpenTarget(target({ program }), { path: '/p' })

        expect(spawn).not.toHaveBeenCalled()
        expect(execFile).toHaveBeenCalledWith(
          '/usr/bin/open',
          ['-a', expect.stringMatching(/Rider\.app/i), '/p'],
          expect.any(Function),
        )
      },
    )

    it('treats a name with a dot but no separator as a bare name: PATH first, then open -a', async () => {
      const fromPath = await loadRunner('darwin', {
        pathVariable: '/usr/bin',
        existingFiles: ['/usr/bin/foo.bar'],
      })
      await fromPath.runOpenTarget(target({ program: 'foo.bar' }), { path: '/p' })
      expect(fromPath.spawn).toHaveBeenCalledWith('/usr/bin/foo.bar', ['/p'], expect.anything())

      vi.resetModules()
      const fromOpen = await loadRunner('darwin', { macApplications: ['Rider 2025.3'] })
      await fromOpen.runOpenTarget(target({ program: 'Rider 2025.3' }), { path: '/p' })
      expect(fromOpen.spawn).not.toHaveBeenCalled()
      expect(fromOpen.execFile).toHaveBeenCalledWith(
        '/usr/bin/open',
        ['-a', 'Rider 2025.3', '/p'],
        expect.any(Function),
      )
    })

    it('says "not found" only when open says it cannot find the application', async () => {
      const { runOpenTarget, execFile } = await loadRunner('darwin')
      execFile.mockImplementationOnce((_file, _args, callback) => {
        callback(Object.assign(new Error('exit 1'), { stderr: 'The file /p does not exist.' }))
      })

      await expect(
        runOpenTarget(target({ program: '/Applications/Rider.app' }), { path: '/p' }),
      ).rejects.toMatchObject({ params: { reason: 'start_failed' } })
    })
  })

  describe('launch details', () => {
    it('detaches the child from Main so it cannot keep Main alive', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux')

      await runOpenTarget(target(), { path: '/p' })

      const child = spawn.mock.results[0].value as { unref: ReturnType<typeof vi.fn> }
      expect(child.unref).toHaveBeenCalledTimes(1)
    })

    it('fills {projectRoot} with the folder when the caller gives no project', async () => {
      const { runOpenTarget, spawn } = await loadRunner('linux')

      await runOpenTarget(target({ args: ['--root', '{projectRoot}'] }), { path: '/work/app' })

      expect(spawn).toHaveBeenCalledWith(
        '/opt/rider/bin/rider.sh',
        ['--root', '/work/app'],
        expect.anything(),
      )
    })
  })
})
