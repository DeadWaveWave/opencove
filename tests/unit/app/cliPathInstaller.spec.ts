import { tmpdir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { mkdir, mkdtemp, open, readFile, rm, unlink, writeFile } =
  await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises')

const { execFileMock } = vi.hoisted(() => ({
  execFileMock: vi.fn<typeof import('node:child_process').execFile>(),
}))

let beforeRename: (() => Promise<void>) | undefined
let denyRename = false
const fsEvents: string[] = []
let mockRootDir = ''
let mockHomeDir = ''
let mockAppPath = ''
let mockIsPackaged = false
let previousResourcesPathDescriptor: PropertyDescriptor | undefined
let originalPlatform: NodeJS.Platform
let originalLocalAppData: string | undefined
let originalPath: string | undefined

// The installer intentionally probes system bins, even with a mocked home. Keep
// every filesystem operation inside the fixture, including existing wrappers.
function resolveFixturePath(filePath: string): string {
  if (!mockRootDir) {
    throw new Error('CLI installer fixture is not initialized')
  }

  const normalized = resolve(filePath)
  const relativePath = relative(mockRootDir, normalized)
  if (!isAbsolute(relativePath) && relativePath !== '..' && !relativePath.startsWith(`..${sep}`)) {
    return normalized
  }

  if (normalized === resolve(process.execPath)) {
    return join(mockRootDir, 'electron')
  }

  for (const [index, binDir] of ['/opt/homebrew/bin', '/usr/local/bin'].entries()) {
    const relativeBinPath = relative(resolve(binDir), normalized)
    if (relativeBinPath === '' || relativeBinPath.startsWith('opencove')) {
      return join(mockRootDir, 'system-bins', String(index), relativeBinPath)
    }
  }

  throw new Error(`CLI installer attempted filesystem access outside its fixture: ${filePath}`)
}

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>()
  // Deliberately do not spread fs: new installer IO must be isolated explicitly.
  const sandboxedFs = {
    open: (path: string, flags: string, mode?: number) =>
      fs.open(resolveFixturePath(path), flags, mode),
    stat: (path: string) => fs.stat(resolveFixturePath(path)),
    unlink: (path: string) => fs.unlink(resolveFixturePath(path)),
    rename: async (from: string, to: string) => {
      if (denyRename) {
        return Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }))
      }
      await beforeRename?.()
      fsEvents.push(`rename:${to}`)
      return fs.rename(resolveFixturePath(from), resolveFixturePath(to))
    },
    access: (path: string, mode?: number) => fs.access(resolveFixturePath(path), mode),
    mkdir: (path: string, options?: Parameters<typeof fs.mkdir>[1]) =>
      fs.mkdir(resolveFixturePath(path), options),
    readFile: (path: string, options?: Parameters<typeof fs.readFile>[1]) =>
      fs.readFile(resolveFixturePath(path), options),
    rm: (path: string, options?: Parameters<typeof fs.rm>[1]) =>
      fs.rm(resolveFixturePath(path), options),
    writeFile: (path: string, data: string, options?: Parameters<typeof fs.writeFile>[2]) => {
      fsEvents.push(`write:${path}`)
      return fs.writeFile(resolveFixturePath(path), data, options)
    },
  }
  return { ...sandboxedFs, default: sandboxedFs }
})

vi.mock('node:child_process', () => ({
  execFile: execFileMock,
  default: {
    execFile: execFileMock,
  },
}))

function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', {
    configurable: true,
    value: platform,
  })
}

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'home') {
        return mockHomeDir
      }

      return mockAppPath
    },
    getAppPath: () => mockAppPath,
    get isPackaged() {
      return mockIsPackaged
    },
  },
}))

async function createPackagedCli(resourcesDir: string): Promise<string> {
  const cliPath = resolve(resourcesDir, 'app.asar', 'out', 'cli', 'opencove.mjs')
  await mkdir(resolve(resourcesDir, 'app.asar', 'out', 'cli'), { recursive: true })
  await writeFile(cliPath, '#!/usr/bin/env node\n', 'utf8')
  return cliPath
}

describe('cliPathInstaller', () => {
  beforeEach(async () => {
    beforeRename = undefined
    denyRename = false
    fsEvents.length = 0
    execFileMock.mockReset()
    originalPlatform = process.platform
    originalLocalAppData = process.env.LOCALAPPDATA
    originalPath = process.env.PATH
    mockRootDir = await mkdtemp(join(tmpdir(), 'opencove-cli-installer-'))
    mockHomeDir = resolve(mockRootDir, 'home')
    mockAppPath = resolve(mockRootDir, 'app')
    mockIsPackaged = true
    const resourcesDir = resolve(mockRootDir, 'resources')
    previousResourcesPathDescriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
    Object.defineProperty(process, 'resourcesPath', {
      configurable: true,
      value: resourcesDir,
    })
    await writeFile(resolveFixturePath(process.execPath), '', { mode: 0o755 })
    await createPackagedCli(resourcesDir)
  })

  afterEach(async () => {
    setPlatform(originalPlatform)
    if (originalLocalAppData === undefined) {
      delete process.env.LOCALAPPDATA
    } else {
      process.env.LOCALAPPDATA = originalLocalAppData
    }
    if (originalPath === undefined) {
      delete process.env.PATH
    } else {
      process.env.PATH = originalPath
    }
    vi.resetModules()
    vi.restoreAllMocks()

    if (previousResourcesPathDescriptor) {
      Object.defineProperty(process, 'resourcesPath', previousResourcesPathDescriptor)
    } else {
      delete process.resourcesPath
    }

    const rootDir = mockRootDir
    mockRootDir = ''
    mockHomeDir = ''
    mockAppPath = ''
    mockIsPackaged = false
    if (rootDir) {
      await rm(rootDir, { recursive: true, force: true })
    }
  })

  it.each(['darwin', 'linux'] as const)(
    'installs from packaged resources in the user bin when system bins are unavailable on %s',
    async platform => {
      setPlatform(platform)
      const { installCliToPath, resolveCliPathStatus } =
        await import('../../../src/app/main/cli/cliPathInstaller')

      const status = await installCliToPath()

      expect(status.installed).toBe(true)
      expect(status.healthy).toBe(true)
      expect(status.path).toBe(resolve(mockHomeDir, '.local', 'bin', 'opencove'))

      const wrapper = await readFile(status.path ?? '', 'utf8')
      expect(wrapper).toContain('# OPENCOVE_WRAPPER_KIND=runtime')
      expect(wrapper).toContain('# OPENCOVE_INSTALL_OWNER=desktop')
      expect(wrapper).toContain(
        resolve(process.resourcesPath, 'app.asar', 'out', 'cli', 'opencove.mjs'),
      )

      await expect(resolveCliPathStatus()).resolves.toEqual(status)
    },
  )

  it.each([
    ['darwin', '/opt/homebrew/bin'],
    ['linux', '/usr/local/bin'],
  ] as const)(
    'installs, updates, and uninstalls a system launcher on %s inside the fixture',
    async (platform, binDir) => {
      setPlatform(platform)
      const launcherPath = join(binDir, 'opencove')
      const fixtureLauncherPath = resolveFixturePath(launcherPath)
      await mkdir(resolveFixturePath(binDir), { recursive: true })
      const { installCliToPath, resolveCliPathStatus, uninstallCliFromPath } =
        await import('../../../src/app/main/cli/cliPathInstaller')

      await expect(installCliToPath()).resolves.toEqual({
        installed: true,
        path: launcherPath,
        healthy: true,
      })
      await expect(readFile(fixtureLauncherPath, 'utf8')).resolves.toContain(
        'OPENCOVE_INSTALL_OWNER=desktop',
      )

      await writeFile(
        fixtureLauncherPath,
        '# __OPENCOVE_CLI_WRAPPER__\n# OPENCOVE_INSTALL_OWNER=desktop\n',
      )
      await expect(resolveCliPathStatus()).resolves.toEqual({
        installed: true,
        path: launcherPath,
        healthy: false,
      })
      await expect(installCliToPath()).resolves.toEqual({
        installed: true,
        path: launcherPath,
        healthy: true,
      })
      await expect(resolveCliPathStatus()).resolves.toEqual({
        installed: true,
        path: launcherPath,
        healthy: true,
      })
      await expect(uninstallCliFromPath()).resolves.toEqual({
        installed: false,
        path: null,
        healthy: false,
      })
      await expect(readFile(fixtureLauncherPath, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
    },
  )

  it('marks an owned launcher as unhealthy when the target script is missing', async () => {
    setPlatform('linux')
    const { installCliToPath, resolveCliPathStatus } =
      await import('../../../src/app/main/cli/cliPathInstaller')

    const installed = await installCliToPath()
    await unlink(resolve(process.resourcesPath, 'app.asar', 'out', 'cli', 'opencove.mjs'))

    await expect(resolveCliPathStatus()).resolves.toEqual({
      installed: true,
      path: installed.path,
      healthy: false,
    })
  })

  it('installs a Windows cmd launcher and adds the user bin dir to PATH', async () => {
    setPlatform('win32')
    const localAppData = resolve(mockHomeDir, '..', 'LocalAppData')
    const userBinDir = resolve(localAppData, 'OpenCove', 'bin')
    process.env.LOCALAPPDATA = localAppData
    process.env.PATH = 'C:\\Windows\\System32'
    execFileMock.mockImplementation((_file, _args, options, callback) => {
      const cb = typeof options === 'function' ? options : callback
      cb?.(null, '', '')
      return {} as ReturnType<typeof execFileMock>
    })

    const { installCliToPath, resolveCliPathStatus } =
      await import('../../../src/app/main/cli/cliPathInstaller')

    const status = await installCliToPath()

    expect(status.installed).toBe(true)
    expect(status.healthy).toBe(true)
    expect(status.path).toBe(resolve(userBinDir, 'opencove.cmd'))

    const wrapper = await readFile(status.path ?? '', 'utf8')
    expect(wrapper).toContain('rem __OPENCOVE_CLI_WRAPPER__')
    expect(wrapper).toContain('rem OPENCOVE_INSTALL_OWNER=desktop')
    expect(wrapper).toContain('rem OPENCOVE_WRAPPER_KIND=runtime')
    expect(wrapper).toContain('set "ELECTRON_RUN_AS_NODE=1"')
    expect(wrapper).toContain('"%ELECTRON_BIN%" "%CLI_SCRIPT%" %*')
    expect(process.env.PATH).toContain(userBinDir)
    expect(execFileMock).toHaveBeenCalledTimes(1)

    await expect(resolveCliPathStatus()).resolves.toEqual(status)
  })

  it('does not report or uninstall a standalone Windows launcher as Desktop-owned', async () => {
    setPlatform('win32')
    const localAppData = resolve(mockHomeDir, '..', 'LocalAppData')
    const userBinDir = resolve(localAppData, 'OpenCove', 'bin')
    const launcherPath = resolve(userBinDir, 'opencove.cmd')
    const cliPath = resolve(process.resourcesPath, 'app.asar', 'out', 'cli', 'opencove.mjs')
    process.env.LOCALAPPDATA = localAppData
    process.env.PATH = `${userBinDir};C:\\Windows\\System32`
    await mkdir(userBinDir, { recursive: true })
    await writeFile(
      launcherPath,
      [
        '@echo off',
        'rem __OPENCOVE_CLI_WRAPPER__',
        'rem OPENCOVE_INSTALL_OWNER=standalone',
        'rem OPENCOVE_WRAPPER_KIND=runtime',
        `rem OPENCOVE_ELECTRON_BIN=${process.execPath}`,
        `rem OPENCOVE_CLI_SCRIPT=${cliPath}`,
        '',
      ].join('\r\n'),
      'utf8',
    )

    const { resolveCliPathStatus, uninstallCliFromPath } =
      await import('../../../src/app/main/cli/cliPathInstaller')

    await expect(resolveCliPathStatus()).resolves.toEqual({
      installed: false,
      path: null,
      healthy: false,
    })
    await expect(uninstallCliFromPath()).resolves.toEqual({
      installed: false,
      path: null,
      healthy: false,
    })
    await expect(readFile(launcherPath, 'utf8')).resolves.toContain(
      'OPENCOVE_INSTALL_OWNER=standalone',
    )
  })
  it.each([
    ['linux', 'desktop', false, true],
    ['win32', 'desktop', false, true],
    ['linux', 'standalone', false, false],
    ['linux', 'desktop', true, false],
    ['linux', 'other-desktop', false, false],
    ['linux', '', false, true],
  ] as const)('repairs legacy %s owner=%s denied=%s', async (platform, owner, denied, repaired) => {
    setPlatform(platform)
    denyRename = denied
    process.env.LOCALAPPDATA = mockHomeDir
    const target =
      platform === 'win32'
        ? join(mockHomeDir, 'OpenCove', 'bin', 'opencove.cmd')
        : join(mockHomeDir, '.local', 'bin', 'opencove')
    const legacy = resolve(process.resourcesPath, 'app.asar/src/app/cli/opencove.mjs')
    const prefix = platform === 'win32' ? 'rem' : '#'
    const wrapper = [
      `${prefix} __OPENCOVE_CLI_WRAPPER__`,
      ...(owner
        ? [`${prefix} OPENCOVE_INSTALL_OWNER=${owner === 'other-desktop' ? 'desktop' : owner}`]
        : []),
      `${prefix} OPENCOVE_WRAPPER_KIND=runtime`,
      `${prefix} OPENCOVE_ELECTRON_BIN=${owner === 'other-desktop' ? '/other/electron' : process.execPath}`,
      `${prefix} OPENCOVE_CLI_SCRIPT=${legacy}`,
    ].join('\n')
    await mkdir(resolve(target, '..'), { recursive: true })
    await writeFile(target, wrapper)
    const { repairLegacyCliLaunchers } = await import('../../../src/app/main/cli/cliPathInstaller')
    await repairLegacyCliLaunchers()
    const actual = await readFile(target, 'utf8')
    if (repaired) {
      expect(actual).toContain(resolve(process.resourcesPath, 'app.asar/out/cli/opencove.mjs'))
      expect(actual).not.toContain(legacy)
      if (platform === 'win32') {
        expect(actual).toContain('%*')
      }
    } else {
      expect(actual).toBe(wrapper)
    }
  })
  it('leaves candidate directories untouched when no Desktop launcher exists', async () => {
    setPlatform('linux')
    const bin = join(mockHomeDir, '.local/bin')
    const { repairLegacyCliLaunchers } = await import('../../../src/app/main/cli/cliPathInstaller')
    await expect(repairLegacyCliLaunchers()).resolves.toBeUndefined()
    await expect(readFile(join(bin, 'opencove.lock'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    })
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'opencove'), '#!/bin/sh\necho user-owned\n')
    await repairLegacyCliLaunchers()
    await expect(readFile(join(bin, 'opencove.lock'), 'utf8')).rejects.toMatchObject({
      code: 'ENOENT',
    })
    expect(await readFile(join(bin, 'opencove'), 'utf8')).toBe('#!/bin/sh\necho user-owned\n')
  })

  it('excludes a concurrent publisher between the final ownership read and rename', async () => {
    setPlatform('linux')
    const target = join(mockHomeDir, '.local/bin/opencove')
    const legacy = resolve(process.resourcesPath, 'app.asar/src/app/cli/opencove.mjs')
    const desktop = `# __OPENCOVE_CLI_WRAPPER__
# OPENCOVE_INSTALL_OWNER=desktop
# OPENCOVE_ELECTRON_BIN=${process.execPath}
# OPENCOVE_CLI_SCRIPT=${legacy}`
    const standalone = '# __OPENCOVE_CLI_WRAPPER__\n# OPENCOVE_INSTALL_OWNER=standalone\n'
    await mkdir(resolve(target, '..'), { recursive: true })
    await writeFile(target, desktop)
    const { repairLegacyCliLaunchers } = await import('../../../src/app/main/cli/cliPathInstaller')
    let attempts = 0
    beforeRename = async () => {
      attempts += 1
      // Real exclusive open, exactly at the former TOCTOU gap. No sleeps or scheduling guesses.
      await expect(open(`${target}.lock`, 'wx')).rejects.toMatchObject({ code: 'EEXIST' })
    }
    await repairLegacyCliLaunchers()
    expect(attempts).toBe(1)
    const lock = await open(`${target}.lock`, 'wx')
    try {
      await writeFile(target, standalone)
      await repairLegacyCliLaunchers()
      expect(await readFile(target, 'utf8')).toBe(standalone)
    } finally {
      await lock.close()
      await unlink(`${target}.lock`)
    }
    await repairLegacyCliLaunchers()
    expect(await readFile(target, 'utf8')).toBe(standalone)
    expect(attempts).toBe(1)
  })

  it.each(['desktop', ''])('repairs Windows percent paths with owner=%s', async owner => {
    setPlatform('win32')
    const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
    const executable = join(mockRootDir, 'a%b', 'Electron.exe')
    const resources = join(mockRootDir, 'a%b', 'resources')
    await mkdir(resolve(executable, '..'), { recursive: true })
    await writeFile(executable, '', { mode: 0o755 })
    Object.defineProperty(process, 'execPath', { configurable: true, value: executable })
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
    process.env.LOCALAPPDATA = mockHomeDir
    try {
      const cli = await createPackagedCli(resources)
      const target = join(mockHomeDir, 'OpenCove/bin/opencove.cmd')
      await mkdir(resolve(target, '..'), { recursive: true })
      const encode = (value: string) => value.replaceAll('%', '%%')
      await writeFile(
        target,
        [
          'rem __OPENCOVE_CLI_WRAPPER__',
          ...(owner ? [`rem OPENCOVE_INSTALL_OWNER=${owner}`] : []),
          `rem OPENCOVE_ELECTRON_BIN=${encode(executable)}`,
          `rem OPENCOVE_CLI_SCRIPT=${encode(resolve(resources, 'app.asar/src/app/cli/opencove.mjs'))}`,
        ].join('\n'),
      )
      const { repairLegacyCliLaunchers, resolveCliPathStatus } =
        await import('../../../src/app/main/cli/cliPathInstaller')
      await repairLegacyCliLaunchers()
      expect(await readFile(target, 'utf8')).toContain(`set "CLI_SCRIPT=${encode(cli)}"`)
      expect(await resolveCliPathStatus()).toEqual({ installed: true, path: target, healthy: true })
    } finally {
      Object.defineProperty(process, 'execPath', originalExecPath)
    }
  })

  describe('Windows user PATH update', () => {
    const accept = (): void => {
      execFileMock.mockImplementation((_file, _args, options, callback) => {
        const cb = typeof options === 'function' ? options : callback
        cb?.(null, '', '')
        return {} as ReturnType<typeof execFileMock>
      })
    }

    async function installOnWindows(): Promise<string> {
      setPlatform('win32')
      const localAppData = resolve(mockHomeDir, '..', 'LocalAppData')
      process.env.LOCALAPPDATA = localAppData
      process.env.PATH = 'C:\\Windows\\System32'
      const { installCliToPath } = await import('../../../src/app/main/cli/cliPathInstaller')
      await installCliToPath()
      return resolve(localAppData, 'OpenCove', 'bin')
    }

    function lastCall(): {
      args: string[]
      env: Record<string, string>
      script: string
      options: { windowsHide?: boolean }
    } {
      const call = execFileMock.mock.calls.at(-1) as unknown as [
        string,
        string[],
        { env?: Record<string, string>; windowsHide?: boolean },
      ]
      const encoded = call[1][call[1].indexOf('-EncodedCommand') + 1] ?? ''
      return {
        args: call[1],
        env: call[2].env ?? {},
        options: call[2],
        script: Buffer.from(encoded, 'base64').toString('utf16le'),
      }
    }

    it('hands the target, action and variable to PowerShell through the environment only', async () => {
      accept()
      const userBinDir = await installOnWindows()

      const { args, env, script, options } = lastCall()
      expect(options.windowsHide).toBe(true)
      expect(args.slice(0, 5)).toEqual([
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-EncodedCommand',
      ])
      expect(args).toContain('-EncodedCommand')
      expect(args).not.toContain('-Command')
      expect(args.join('\n')).not.toContain(userBinDir)
      expect(script).not.toContain(userBinDir)
      expect(env).toMatchObject({
        OPENCOVE_PATH_TARGET: userBinDir,
        OPENCOVE_PATH_ACTION: 'add',
        OPENCOVE_PATH_VARIABLE: 'Path',
      })
    })

    it('passes the given variable name through the environment', async () => {
      accept()
      const { updateWindowsUserPath } = await import('../../../src/app/main/cli/cliPathInstaller')

      await updateWindowsUserPath('C:\\x', 'add', 'OPENCOVE_SCRATCH_PATH')

      expect(lastCall().env).toMatchObject({ OPENCOVE_PATH_VARIABLE: 'OPENCOVE_SCRATCH_PATH' })
    })

    it('removes the folder from this process PATH on uninstall', async () => {
      accept()
      const userBinDir = await installOnWindows()
      expect(process.env.PATH).toContain(userBinDir)
      const { uninstallCliFromPath } = await import('../../../src/app/main/cli/cliPathInstaller')

      await uninstallCliFromPath()

      expect(process.env.PATH).toBe('C:\\Windows\\System32')
    })

    it('asks to remove on uninstall', async () => {
      accept()
      const userBinDir = await installOnWindows()
      const { uninstallCliFromPath } = await import('../../../src/app/main/cli/cliPathInstaller')

      await uninstallCliFromPath()

      expect(execFileMock).toHaveBeenCalledTimes(2)
      expect(lastCall().env).toMatchObject({
        OPENCOVE_PATH_TARGET: userBinDir,
        OPENCOVE_PATH_ACTION: 'remove',
      })
    })

    it('edits the raw registry value and keeps its type instead of the expanding .NET accessors', async () => {
      accept()
      await installOnWindows()

      const { script } = lastCall()
      expect(script).toContain('DoNotExpandEnvironmentNames')
      expect(script).toContain('GetValueKind')
      expect(script).toContain('.SetValue(')
      expect(script).not.toContain("GetEnvironmentVariable('Path'")
      expect(script).not.toContain("SetEnvironmentVariable('Path'")
    })

    it('reports a failure as plain text with exit code 1 and compares quoted and slash spellings', async () => {
      accept()
      await installOnWindows()

      const { script } = lastCall()
      expect(script).toContain('catch {')
      expect(script).toContain('[Console]::Error.WriteLine($_.Exception.Message)')
      expect(script).toContain('exit 1')
      expect(script).toContain(".Trim().Trim('\"').Replace('/', '\\')")
    })

    it('tells new processes about the change', async () => {
      accept()
      await installOnWindows()

      expect(lastCall().script).toContain('SetEnvironmentVariable')
    })

    it('records the exit code and PowerShell error text, not the script, when the update fails', async () => {
      setPlatform('win32')
      process.env.LOCALAPPDATA = resolve(mockHomeDir, '..', 'LocalAppData')
      const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
      execFileMock.mockImplementation((_file, _args, options, callback) => {
        const cb = typeof options === 'function' ? options : callback
        cb?.(
          Object.assign(new Error('Command failed: powershell.exe -EncodedCommand AAAA'), {
            code: 1,
            stderr: 'Exception calling "SetValue": Requested registry access is not allowed.',
          }) as never,
          '',
          '',
        )
        return {} as ReturnType<typeof execFileMock>
      })
      const { installCliToPath } = await import('../../../src/app/main/cli/cliPathInstaller')

      const failure = await installCliToPath().then(
        () => null,
        (error: unknown) => error as { code: string; debugMessage?: string },
      )

      expect(failure?.code).toBe('common.unexpected')
      expect(failure?.debugMessage).toContain('exit code 1')
      expect(failure?.debugMessage).toContain('Requested registry access is not allowed')
      expect(failure?.debugMessage).not.toContain('-EncodedCommand')
      expect(logged.mock.calls.flat().join(' ')).toContain('Requested registry access')
    })
  })

  describe('Windows launcher text', () => {
    it('tests for an archive path with cmd substitution, not findstr escapes, and keeps echo out of blocks', async () => {
      const { buildWindowsWrapperScript } =
        await import('../../../src/app/main/cli/cliPathInstaller')

      const wrapper = buildWindowsWrapperScript(
        'C:\\a (x86)\\Open.exe',
        'C:\\a (x86)\\app.asar\\cli.mjs',
      )

      expect(wrapper).not.toContain('findstr')
      expect(wrapper).toContain('if not "%CLI_SCRIPT:.asar\\=%"=="%CLI_SCRIPT%" goto')
      expect(wrapper).toContain('if not "%CLI_SCRIPT:.asar/=%"=="%CLI_SCRIPT%" goto')
      expect(wrapper).toContain('setlocal DisableDelayedExpansion')
      // A ")" in a path ends a parenthesised block, so no message may sit inside one.
      expect(wrapper).not.toMatch(/\(\s*$/m)
      expect(wrapper).toContain('echo [opencove] CLI entry not found: !CLI_SCRIPT!')
      expect(wrapper).toContain('echo [opencove] OpenCove executable not found: !ELECTRON_BIN!')
    })

    it('keeps a non-ASCII launcher pure ASCII and loads the paths from a UTF-8 sidecar', async () => {
      const { buildWindowsPathsFile, buildWindowsWrapperScript } =
        await import('../../../src/app/main/cli/cliPathInstaller')

      const ascii = buildWindowsWrapperScript('C:\\a\\Open.exe', 'C:\\a\\app.asar\\cli.mjs')
      const accented = buildWindowsWrapperScript(
        'C:\\Jos\u00e9\\Open.exe',
        'C:\\Jos\u00e9\\app.asar\\cli.mjs',
      )

      // cmd misreads a batch file with any byte above 0x7F, so the launcher itself must have none.
      expect(accented).toMatch(/^[\u0020-\u007e\r\n]*$/)
      expect(accented).toContain('rem OPENCOVE_PATHS_FILE=opencove.cmd.paths')
      expect(accented).toContain('chcp 65001 >nul')
      expect(accented.match(/^chcp %OPENCOVE_CODE_PAGE% >nul$/gm)).toHaveLength(3)
      expect(accented).not.toContain('rem OPENCOVE_ELECTRON_BIN=')
      expect(ascii).not.toContain('chcp')
      expect(ascii).not.toContain('OPENCOVE_PATHS_FILE')
      expect(ascii).toContain('set "ELECTRON_BIN=C:\\a\\Open.exe"')
      expect(buildWindowsPathsFile('C:\\a\\Open.exe', 'C:\\a\\app.asar\\cli.mjs')).toBeNull()
      expect(buildWindowsPathsFile('C:\\Jos\u00e9\\Open.exe', 'C:\\Jos\u00e9\\cli.mjs')).toBe(
        'C:\\Jos\u00e9\\Open.exe|C:\\Jos\u00e9\\cli.mjs\n',
      )
    })

    it('installs, reports and uninstalls a launcher whose paths are non-ASCII', async () => {
      setPlatform('win32')
      execFileMock.mockImplementation((_file, _args, options, callback) => {
        const cb = typeof options === 'function' ? options : callback
        cb?.(null, '', '')
        return {} as ReturnType<typeof execFileMock>
      })
      const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
      const executable = join(mockRootDir, 'Jos\u00e9', 'Electron.exe')
      const resources = join(mockRootDir, 'Jos\u00e9', 'resources')
      await mkdir(resolve(executable, '..'), { recursive: true })
      await writeFile(executable, '', { mode: 0o755 })
      Object.defineProperty(process, 'execPath', { configurable: true, value: executable })
      Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
      process.env.LOCALAPPDATA = mockHomeDir
      try {
        const cli = await createPackagedCli(resources)
        const { installCliToPath, resolveCliPathStatus, uninstallCliFromPath } =
          await import('../../../src/app/main/cli/cliPathInstaller')

        const status = await installCliToPath()

        expect(status).toMatchObject({ installed: true, healthy: true })
        expect(await readFile(`${status.path}.paths`, 'utf8')).toBe(`${executable}|${cli}\n`)
        expect(await resolveCliPathStatus()).toEqual(status)

        await unlink(cli)
        expect(await resolveCliPathStatus()).toMatchObject({ installed: true, healthy: false })

        await uninstallCliFromPath()
        await expect(readFile(`${status.path}.paths`, 'utf8')).rejects.toMatchObject({
          code: 'ENOENT',
        })
      } finally {
        Object.defineProperty(process, 'execPath', originalExecPath)
      }
    })

    async function useRoot(dir: string): Promise<{ executable: string; cli: string }> {
      const executable = join(mockRootDir, dir, 'Electron.exe')
      const resources = join(mockRootDir, dir, 'resources')
      await mkdir(resolve(executable, '..'), { recursive: true })
      await writeFile(executable, '', { mode: 0o755 })
      Object.defineProperty(process, 'execPath', { configurable: true, value: executable })
      Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
      return { executable, cli: await createPackagedCli(resources) }
    }

    function acceptPathUpdates(): void {
      execFileMock.mockImplementation((_file, _args, options, callback) => {
        const cb = typeof options === 'function' ? options : callback
        cb?.(null, '', '')
        return {} as ReturnType<typeof execFileMock>
      })
    }

    it('removes a stale sidecar when an ASCII location replaces a non-ASCII one, and writes it first', async () => {
      setPlatform('win32')
      acceptPathUpdates()
      process.env.LOCALAPPDATA = mockHomeDir
      const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
      try {
        await useRoot('Jos\u00e9')
        const { installCliToPath } = await import('../../../src/app/main/cli/cliPathInstaller')
        const first = await installCliToPath()
        const sidecar = `${first.path}.paths`
        const written = fsEvents.filter(event => event.startsWith('write:'))
        expect(written.findIndex(event => event.endsWith('.paths'))).toBeGreaterThanOrEqual(0)
        expect(written.findIndex(event => event.endsWith('.paths'))).toBeLessThan(
          written.findIndex(event => event.endsWith('opencove.cmd')),
        )
        expect(await readFile(sidecar, 'utf8')).toContain('Jos\u00e9')

        await useRoot('plain')
        await installCliToPath()

        await expect(readFile(sidecar, 'utf8')).rejects.toMatchObject({ code: 'ENOENT' })
      } finally {
        Object.defineProperty(process, 'execPath', originalExecPath)
      }
    })

    it.each([false, true])(
      'repairs a legacy launcher for a non-ASCII location with the sidecar written first, and leaves no orphan when the rename is denied=%s',
      async denied => {
        setPlatform('win32')
        process.env.LOCALAPPDATA = mockHomeDir
        const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
        try {
          const { executable, cli } = await useRoot('Jos\u00e9')
          const target = join(mockHomeDir, 'OpenCove/bin/opencove.cmd')
          const legacy = resolve(process.resourcesPath, 'app.asar/src/app/cli/opencove.mjs')
          const wrapper = [
            'rem __OPENCOVE_CLI_WRAPPER__',
            'rem OPENCOVE_INSTALL_OWNER=desktop',
            'rem OPENCOVE_WRAPPER_KIND=runtime',
            `rem OPENCOVE_ELECTRON_BIN=${executable}`,
            `rem OPENCOVE_CLI_SCRIPT=${legacy}`,
          ].join('\n')
          await mkdir(resolve(target, '..'), { recursive: true })
          await writeFile(target, wrapper)
          fsEvents.length = 0
          denyRename = denied
          const { repairLegacyCliLaunchers } =
            await import('../../../src/app/main/cli/cliPathInstaller')

          await repairLegacyCliLaunchers()

          if (denied) {
            expect(await readFile(target, 'utf8')).toBe(wrapper)
            await expect(readFile(`${target}.paths`, 'utf8')).rejects.toMatchObject({
              code: 'ENOENT',
            })
          } else {
            expect(await readFile(`${target}.paths`, 'utf8')).toBe(`${executable}|${cli}\n`)
            const sidecarWrite = fsEvents.findIndex(event => event === `write:${target}.paths`)
            const renameEvent = fsEvents.findIndex(event => event === `rename:${target}`)
            expect(sidecarWrite).toBeGreaterThanOrEqual(0)
            expect(sidecarWrite).toBeLessThan(renameEvent)
          }
        } finally {
          Object.defineProperty(process, 'execPath', originalExecPath)
        }
      },
    )

    it('names the profile folder through its variable so a non-ASCII profile needs no sidecar', async () => {
      const { buildWindowsPathsFile, buildWindowsWrapperScript } =
        await import('../../../src/app/main/cli/cliPathInstaller')
      const local = 'C:\\Users\\Jos\u00e9\\AppData\\Local'
      const env = { LOCALAPPDATA: local, USERPROFILE: 'C:\\Users\\Jos\u00e9' }
      const exe = `${local.toUpperCase()}\\Programs\\OpenCove\\OpenCove.exe`
      const script = `${local}\\Programs\\OpenCove\\resources\\app.asar\\out\\cli\\opencove.mjs`

      const wrapper = buildWindowsWrapperScript(exe, script, env)

      expect(wrapper).toMatch(/^[\u0020-\u007e\r\n]*$/)
      expect(wrapper).toContain(
        'set "ELECTRON_BIN=%LOCALAPPDATA%\\Programs\\OpenCove\\OpenCove.exe"',
      )
      expect(wrapper).toContain('rem OPENCOVE_CLI_SCRIPT=%LOCALAPPDATA%\\Programs\\')
      expect(wrapper).not.toContain('chcp')
      expect(buildWindowsPathsFile(exe, script, env)).toBeNull()

      // The longer of the two folders wins; a path outside both still needs the sidecar.
      const other = buildWindowsWrapperScript('C:\\Users\\Jos\u00e9\\tools\\a.exe', script, env)
      expect(other).toContain('set "ELECTRON_BIN=%USERPROFILE%\\tools\\a.exe"')
      expect(other).toContain('set "CLI_SCRIPT=%LOCALAPPDATA%\\Programs')
      expect(buildWindowsPathsFile('D:\\Jos\u00e9\\a.exe', script, env)).not.toBeNull()
      const reversed = buildWindowsWrapperScript(
        'C:\\Users\\Jos\u00e9\\AppData\\Local\\a.exe',
        script,
        {
          LOCALAPPDATA: 'C:\\Users\\Jos\u00e9',
          USERPROFILE: 'C:\\Users\\Jos\u00e9\\AppData\\Local',
        },
      )
      expect(reversed).toContain('set "ELECTRON_BIN=%USERPROFILE%\\a.exe"')
      // A folder that merely shares the prefix is not under the variable.
      expect(buildWindowsPathsFile('C:\\Users\\Jos\u00e92\\a.exe', script, env)).not.toBeNull()
    })

    it('installs, reports and uninstalls a launcher under a non-ASCII %LOCALAPPDATA% with no sidecar', async () => {
      setPlatform('win32')
      acceptPathUpdates()
      const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
      process.env.LOCALAPPDATA = join(mockRootDir, 'Jos\u00e9', 'Local')
      try {
        await useRoot(join('Jos\u00e9', 'Local', 'app'))
        const { installCliToPath, resolveCliPathStatus } =
          await import('../../../src/app/main/cli/cliPathInstaller')

        const status = await installCliToPath()

        const wrapper = await readFile(status.path ?? '', 'utf8')
        expect(wrapper).toMatch(/^[\u0020-\u007e\r\n]*$/)
        expect(wrapper).toContain('%LOCALAPPDATA%')
        await expect(readFile(`${status.path}.paths`, 'utf8')).rejects.toMatchObject({
          code: 'ENOENT',
        })
        expect(await resolveCliPathStatus()).toEqual({ ...status, healthy: true })
        expect(status.healthy).toBe(true)
      } finally {
        Object.defineProperty(process, 'execPath', originalExecPath)
      }
    })

    it('restores the code page from the last word of chcp, whatever the label holds', async () => {
      const { buildWindowsWrapperScript } =
        await import('../../../src/app/main/cli/cliPathInstaller')

      const wrapper = buildWindowsWrapperScript('C:\\Jos\u00e9\\a.exe', 'C:\\Jos\u00e9\\b.mjs', {})

      expect(wrapper).toContain(`for /f "tokens=*" %%c in ('chcp') do for %%d in (%%c) do set`)
      expect(wrapper).toContain('set "OPENCOVE_CODE_PAGE=%OPENCOVE_CODE_PAGE:.=%"')
    })
  })
})
