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
    pathCommands?: string[]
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
      if (file === 'which' && (options.pathCommands ?? []).includes(args[0])) {
        callback(null, `/usr/bin/${args[0]}`, '')
        return
      }
      if (file === 'open' && args[0] === '-Ra') {
        if ((options.macApplications ?? []).includes(args[1])) {
          callback(null, '', '')
          return
        }
        callback(new Error('not found'))
        return
      }
      if (file === 'open') {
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
  return { ...runner, spawn, execFile, readdir, stat, access }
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

    it('resolves a bare program name through the OS, not through cmd.exe', async () => {
      const { runOpenTarget, spawn } = await loadRunner('win32')

      await runOpenTarget(target({ program: 'rider64.exe', args: ['{path}'] }), {
        path: 'C:\\work\\app',
      })

      expect(spawn).toHaveBeenCalledWith(
        'rider64.exe',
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
        'open',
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
        pathCommands: ['code'],
        macApplications: ['code'],
      })

      await runOpenTarget(target({ program: 'code' }), { path: '/p' })

      expect(spawn).toHaveBeenCalledWith('code', ['/p'], expect.anything())
      expect(execFile).not.toHaveBeenCalledWith('open', expect.anything(), expect.anything())
    })

    it('then falls back to open -a for a bare application name', async () => {
      const { runOpenTarget, spawn, execFile } = await loadRunner('darwin', {
        macApplications: ['Rider'],
      })

      await runOpenTarget(target({ program: 'Rider' }), { path: '/p' })

      expect(spawn).not.toHaveBeenCalled()
      expect(execFile).toHaveBeenCalledWith('open', ['-a', 'Rider', '/p'], expect.any(Function))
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
        callback(new Error('Unable to find application'))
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
      const { runOpenTarget, spawn } = await loadRunner('linux')

      await runOpenTarget(target({ program: 'code', args: ['{path}'] }), { path: '/p' })

      expect(spawn).toHaveBeenCalledWith('code', ['/p'], expect.anything())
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
})
