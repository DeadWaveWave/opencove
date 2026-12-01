// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { execFileMock } = vi.hoisted(() => ({
  execFileMock: vi.fn<typeof import('node:child_process').execFile>(),
}))

vi.mock('node:child_process', () => ({
  execFile: execFileMock,
  default: { execFile: execFileMock },
}))

let root = ''
vi.mock('electron', () => ({
  app: {
    getPath: () => join(root, 'home'),
    getAppPath: () => join(root, 'app'),
    isPackaged: true,
  },
}))

// What Install CLI keeps beside opencove.cmd on Windows for Git Bash: an extensionless `opencove`
// shell shim, with the same owner marker, health check, repair and uninstall.
describe('Windows Git Bash shim lifecycle', () => {
  const originalPlatform = process.platform
  const originalExecPath = Object.getOwnPropertyDescriptor(process, 'execPath')!
  const originalResourcesPath = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
  const originalLocalAppData = process.env.LOCALAPPDATA
  const originalPath = process.env.PATH
  let binDir = ''
  let cmdPath = ''
  let shimPath = ''
  let executable = ''
  let cli = ''
  let legacyCli = ''

  async function importInstaller() {
    return await import('../../../src/app/main/cli/cliPathInstaller')
  }

  /** An app at `dir`, with the paths this process reports for it. */
  async function useApp(dir: string): Promise<void> {
    executable = join(root, dir, 'OpenCove.exe')
    const resources = join(root, dir, 'resources')
    cli = resolve(resources, 'app.asar', 'out', 'cli', 'opencove.mjs')
    legacyCli = resolve(resources, 'app.asar', 'src', 'app', 'cli', 'opencove.mjs')
    await mkdir(join(resources, 'app.asar', 'out', 'cli'), { recursive: true })
    await writeFile(executable, '', { mode: 0o755 })
    await writeFile(cli, '')
    Object.defineProperty(process, 'execPath', { configurable: true, value: executable })
    Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources })
  }

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'opencove-shim-lifecycle-'))
    execFileMock.mockReset()
    execFileMock.mockImplementation((_file, _args, options, callback) => {
      const cb = typeof options === 'function' ? options : callback
      cb?.(null, '', '')
      return {} as ReturnType<typeof execFileMock>
    })
    Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
    process.env.LOCALAPPDATA = join(root, 'Local')
    process.env.PATH = ''
    binDir = join(root, 'Local', 'OpenCove', 'bin')
    cmdPath = join(binDir, 'opencove.cmd')
    shimPath = join(binDir, 'opencove')
    await useApp('app one')
  })

  afterEach(async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: originalPlatform })
    Object.defineProperty(process, 'execPath', originalExecPath)
    if (originalResourcesPath) {
      Object.defineProperty(process, 'resourcesPath', originalResourcesPath)
    } else {
      delete (process as { resourcesPath?: string }).resourcesPath
    }
    if (originalLocalAppData === undefined) {
      delete process.env.LOCALAPPDATA
    } else {
      process.env.LOCALAPPDATA = originalLocalAppData
    }
    process.env.PATH = originalPath
    vi.resetModules()
    await rm(root, { recursive: true, force: true })
  })

  async function exists(file: string): Promise<boolean> {
    return await readFile(file).then(
      () => true,
      () => false,
    )
  }

  it('writes the shim beside the cmd launcher, with the same marker, owner and targets', async () => {
    const { installCliToPath } = await importInstaller()

    const status = await installCliToPath()

    expect(status).toEqual({ installed: true, path: cmdPath, healthy: true })
    const shim = await readFile(shimPath, 'utf8')
    expect(shim.startsWith('#!/bin/sh\n# __OPENCOVE_CLI_WRAPPER__\n')).toBe(true)
    expect(shim).toContain('# OPENCOVE_INSTALL_OWNER=desktop\n')
    expect(shim).toContain('# OPENCOVE_WRAPPER_KIND=runtime\n')
    expect(shim).toContain(`# OPENCOVE_ELECTRON_BIN=${executable}\n`)
    expect(shim).toContain(`# OPENCOVE_CLI_SCRIPT=${cli}\n`)
    expect(await readFile(cmdPath, 'utf8')).toContain('rem __OPENCOVE_CLI_WRAPPER__')
  })

  it('rewrites a stale shim and the cmd launcher on reinstall', async () => {
    const { installCliToPath } = await importInstaller()
    await installCliToPath()
    await useApp('app two')

    await installCliToPath()

    expect(await readFile(shimPath, 'utf8')).toContain(`# OPENCOVE_ELECTRON_BIN=${executable}\n`)
    expect(await readFile(cmdPath, 'utf8')).toContain(`set "ELECTRON_BIN=${executable}"`)
  })

  it('reads the shim paths raw: a percent sign or a profile variable in them is not expanded', async () => {
    await useApp('50%%off %LOCALAPPDATA% %USERPROFILE%')
    const { installCliToPath, resolveCliPathStatus } = await importInstaller()

    const status = await installCliToPath()

    expect(await readFile(shimPath, 'utf8')).toContain(`# OPENCOVE_ELECTRON_BIN=${executable}\n`)
    expect(status.healthy).toBe(true)
    expect(await resolveCliPathStatus()).toEqual(status)
  })

  it('reports an unhealthy install when the shim points at a missing script, though the cmd launcher works', async () => {
    const { installCliToPath, resolveCliPathStatus } = await importInstaller()
    await installCliToPath()
    const shim = await readFile(shimPath, 'utf8')
    await writeFile(shimPath, shim.replace(`CLI_SCRIPT=${cli}`, `CLI_SCRIPT=${cli}.gone`))

    await expect(resolveCliPathStatus()).resolves.toEqual({
      installed: true,
      path: cmdPath,
      healthy: false,
    })
  })

  it('reports an unhealthy install when the shim points at a missing executable', async () => {
    const { installCliToPath, resolveCliPathStatus } = await importInstaller()
    await installCliToPath()
    const shim = await readFile(shimPath, 'utf8')
    await writeFile(shimPath, shim.replace(executable, `${executable}.gone`))

    expect((await resolveCliPathStatus()).healthy).toBe(false)
  })

  it('keeps an install from before the shim healthy, and a foreign opencove file out of the check', async () => {
    const { installCliToPath, resolveCliPathStatus } = await importInstaller()
    await installCliToPath()

    await rm(shimPath)
    expect((await resolveCliPathStatus()).healthy).toBe(true)

    await writeFile(shimPath, '#!/bin/sh\necho mine\n')
    expect((await resolveCliPathStatus()).healthy).toBe(true)
  })

  it.each([
    ['a foreign file', '#!/bin/sh\necho mine\n'],
    [
      'a standalone launcher',
      '#!/bin/sh\n# __OPENCOVE_CLI_WRAPPER__\n# OPENCOVE_INSTALL_OWNER=standalone\n',
    ],
  ])('leaves %s named opencove alone on install and uninstall', async (_label, foreign) => {
    await mkdir(binDir, { recursive: true })
    await writeFile(shimPath, foreign)
    const { installCliToPath, uninstallCliFromPath } = await importInstaller()

    const status = await installCliToPath()
    expect(status).toMatchObject({ installed: true, path: cmdPath })
    expect(await readFile(shimPath, 'utf8')).toBe(foreign)

    await uninstallCliFromPath()
    expect(await exists(cmdPath)).toBe(false)
    expect(await readFile(shimPath, 'utf8')).toBe(foreign)
  })

  it('removes the shim, the cmd launcher and the sidecar on uninstall', async () => {
    await useApp('José')
    const { installCliToPath, resolveCliPathStatus, uninstallCliFromPath } = await importInstaller()
    await installCliToPath()
    expect(await exists(`${cmdPath}.paths`)).toBe(true)

    await expect(uninstallCliFromPath()).resolves.toEqual({
      installed: false,
      path: null,
      healthy: false,
    })

    expect(await exists(shimPath)).toBe(false)
    expect(await exists(cmdPath)).toBe(false)
    expect(await exists(`${cmdPath}.paths`)).toBe(false)
    expect(await resolveCliPathStatus()).toEqual({ installed: false, path: null, healthy: false })
  })

  describe('an owned shim whose cmd launcher is gone (an older OpenCove removed only the cmd file)', () => {
    it('reports installed and unhealthy, never "not installed"', async () => {
      const { installCliToPath, resolveCliPathStatus } = await importInstaller()
      await installCliToPath()
      await rm(cmdPath)

      await expect(resolveCliPathStatus()).resolves.toEqual({
        installed: true,
        path: cmdPath,
        healthy: false,
      })
    })

    it('is removed by uninstall', async () => {
      const { installCliToPath, uninstallCliFromPath, resolveCliPathStatus } =
        await importInstaller()
      await installCliToPath()
      await rm(cmdPath)

      await expect(uninstallCliFromPath()).resolves.toEqual({
        installed: false,
        path: null,
        healthy: false,
      })

      expect(await exists(shimPath)).toBe(false)
      expect((await resolveCliPathStatus()).installed).toBe(false)
    })

    it('is repaired by Install CLI, which writes the cmd launcher back', async () => {
      const { installCliToPath, resolveCliPathStatus } = await importInstaller()
      await installCliToPath()
      await rm(cmdPath)

      await installCliToPath()

      expect(await exists(cmdPath)).toBe(true)
      expect(await resolveCliPathStatus()).toEqual({
        installed: true,
        path: cmdPath,
        healthy: true,
      })
    })

    it('is reported even when a foreign file stands where the cmd launcher was', async () => {
      const { installCliToPath, resolveCliPathStatus } = await importInstaller()
      await installCliToPath()
      await writeFile(cmdPath, '@echo off\r\necho mine\r\n')

      await expect(resolveCliPathStatus()).resolves.toEqual({
        installed: true,
        path: cmdPath,
        healthy: false,
      })
    })

    it('is not reported when a standalone launcher holds the name', async () => {
      await mkdir(binDir, { recursive: true })
      await writeFile(
        shimPath,
        '#!/bin/sh\n# __OPENCOVE_CLI_WRAPPER__\n# OPENCOVE_INSTALL_OWNER=standalone\n',
      )
      const { resolveCliPathStatus } = await importInstaller()

      await expect(resolveCliPathStatus()).resolves.toEqual({
        installed: false,
        path: null,
        healthy: false,
      })
    })
  })

  it('removes an owned cmd launcher but keeps a foreign opencove file beside it', async () => {
    const { installCliToPath, uninstallCliFromPath } = await importInstaller()
    await installCliToPath()
    await writeFile(shimPath, '#!/bin/sh\necho mine\n')

    await uninstallCliFromPath()

    expect(await exists(cmdPath)).toBe(false)
    expect(await readFile(shimPath, 'utf8')).toBe('#!/bin/sh\necho mine\n')
  })

  describe('startup repair of a launcher that still points at the legacy entry', () => {
    const legacyShim = (): string =>
      [
        '#!/bin/sh',
        '# __OPENCOVE_CLI_WRAPPER__',
        '# OPENCOVE_INSTALL_OWNER=desktop',
        '# OPENCOVE_WRAPPER_KIND=runtime',
        `# OPENCOVE_ELECTRON_BIN=${executable}`,
        `# OPENCOVE_CLI_SCRIPT=${legacyCli}`,
        '',
      ].join('\n')
    const legacyCmd = (): string =>
      [
        'rem __OPENCOVE_CLI_WRAPPER__',
        'rem OPENCOVE_INSTALL_OWNER=desktop',
        `rem OPENCOVE_ELECTRON_BIN=${executable}`,
        `rem OPENCOVE_CLI_SCRIPT=${legacyCli}`,
        '',
      ].join('\n')

    it('rewrites the shim to the current entry, with the cmd launcher beside it', async () => {
      await mkdir(binDir, { recursive: true })
      await writeFile(cmdPath, legacyCmd())
      await writeFile(shimPath, legacyShim())
      const { repairLegacyCliLaunchers, resolveCliPathStatus } = await importInstaller()

      await repairLegacyCliLaunchers()

      const shim = await readFile(shimPath, 'utf8')
      expect(shim).toContain(`CLI_SCRIPT='${cli}'`)
      expect(shim).not.toContain(legacyCli)
      expect(await readFile(cmdPath, 'utf8')).toContain(`set "CLI_SCRIPT=${cli}"`)
      expect(await resolveCliPathStatus()).toEqual({
        installed: true,
        path: cmdPath,
        healthy: true,
      })
    })

    it('rewrites the shim even when the cmd launcher is already current', async () => {
      const { installCliToPath, repairLegacyCliLaunchers } = await importInstaller()
      await installCliToPath()
      await writeFile(shimPath, legacyShim())

      await repairLegacyCliLaunchers()

      expect(await readFile(shimPath, 'utf8')).toContain(`CLI_SCRIPT='${cli}'`)
    })

    it('repairs a legacy shim that is the only Desktop-owned launcher', async () => {
      await mkdir(binDir, { recursive: true })
      await writeFile(shimPath, legacyShim())
      const { repairLegacyCliLaunchers } = await importInstaller()

      await repairLegacyCliLaunchers()

      expect(await readFile(shimPath, 'utf8')).toContain(`CLI_SCRIPT='${cli}'`)
      expect(await exists(cmdPath)).toBe(false)
    })

    it('leaves a standalone-owned shim at the legacy paths alone, beside a Desktop cmd launcher', async () => {
      await mkdir(binDir, { recursive: true })
      const standalone = legacyShim().replace('OWNER=desktop', 'OWNER=standalone')
      await writeFile(shimPath, standalone)
      await writeFile(cmdPath, legacyCmd())
      const { repairLegacyCliLaunchers } = await importInstaller()

      await repairLegacyCliLaunchers()

      expect(await readFile(cmdPath, 'utf8')).toContain(`set "CLI_SCRIPT=${cli}"`)
      expect(await readFile(shimPath, 'utf8')).toBe(standalone)
    })

    it('leaves a foreign opencove file, and a shim of another runtime, as they are', async () => {
      const { installCliToPath, repairLegacyCliLaunchers } = await importInstaller()
      await installCliToPath()
      const elsewhere = legacyShim().replace(executable, join(root, 'elsewhere.exe'))
      await writeFile(shimPath, elsewhere)

      await repairLegacyCliLaunchers()
      expect(await readFile(shimPath, 'utf8')).toBe(elsewhere)

      await writeFile(shimPath, '#!/bin/sh\necho mine\n')
      await repairLegacyCliLaunchers()
      expect(await readFile(shimPath, 'utf8')).toBe('#!/bin/sh\necho mine\n')
    })

    it('creates nothing in a folder that holds no Desktop launcher', async () => {
      const { repairLegacyCliLaunchers } = await importInstaller()

      await repairLegacyCliLaunchers()

      expect(await exists(shimPath)).toBe(false)
      expect(await exists(`${shimPath}.lock`)).toBe(false)
    })
  })
})
