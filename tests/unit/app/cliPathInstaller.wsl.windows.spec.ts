// @vitest-environment node
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => '', getAppPath: () => '', isPackaged: true },
}))

const { publishWindowsLaunchers } = await import('../../../src/app/main/cli/cliPathInstaller')

// Its own file because it needs the WSL guest that CI prepares in a step of its own (#839); the
// generic `.windows.spec.` step runs before the guest exists and excludes this file.
// In GitHub Actions a missing guest is a failure, not a skip: this row is the proof that a WSL
// shell gets no broken command from the Windows launcher folder.
const WSL_DISTRO = process.env.OPENCOVE_TEST_WSL_DISTRO
const WSL_REQUIRED = process.env.GITHUB_ACTIONS === 'true'

describe.runIf(process.platform === 'win32')('Windows launcher folder seen from WSL', () => {
  let scratch = ''

  beforeAll(() => {
    scratch = mkdtempSync(join(tmpdir(), 'opencove-wsl-'))
  })

  afterAll(() => rmSync(scratch, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 }))

  // WSL appends the Windows PATH, so the Windows launcher folder is on a WSL shell's PATH as
  // /mnt/c/... and its files are executable there.
  it.runIf(Boolean(WSL_DISTRO) || WSL_REQUIRED)(
    'gives a WSL shell a clear message, not a run and not a silent failure',
    async () => {
      expect(WSL_DISTRO, 'the CI WSL guest was not prepared').toBeTruthy()
      const root = join(scratch, 'Open Cove App')
      mkdirSync(join(root, 'bin'), { recursive: true })
      mkdirSync(join(root, 'app'), { recursive: true })
      const electron = join(root, 'app', 'node.exe')
      try {
        linkSync(process.execPath, electron)
      } catch {
        copyFileSync(process.execPath, electron)
      }
      // The stand-in reports to a file if it is ever run; it must not be.
      const preload = join(scratch, 'preload.cjs')
      writeFileSync(
        preload,
        `require('node:fs').writeFileSync(process.env.REPORT_FILE, 'ran'); process.exit(0)`,
      )
      const launcher = join(root, 'bin', 'opencove.cmd')
      const script = join(root, 'app', 'resources', 'app.asar', 'out', 'cli', 'opencove.mjs')
      await publishWindowsLaunchers(launcher, electron, script)
      const reportFile = join(scratch, 'wsl-report.json')

      const result = spawnSync(
        'wsl.exe',
        [
          '--distribution',
          WSL_DISTRO!,
          '--exec',
          '/bin/bash',
          '-c',
          'PATH="$PATH:$(wslpath -u "$1")"; opencove ping; echo "exit=$?"',
          'bash',
          dirname(launcher),
        ],
        {
          encoding: 'utf8',
          env: {
            ...process.env,
            PATH: `${dirname(launcher)};${process.env.PATH}`,
            NODE_OPTIONS: `--require=${preload}`,
            REPORT_FILE: reportFile,
            WSL_UTF8: '1',
          },
          timeout: 60_000,
        },
      )

      expect(result.error).toBeUndefined()
      expect(result.stderr).not.toContain('command not found')
      expect(result.stderr).toContain('[opencove]')
      expect(result.stderr).toContain(electron)
      expect(result.stdout.trim()).toBe('exit=127')
      expect(existsSync(reportFile)).toBe(false)
      expect(readFileSync(join(dirname(launcher), 'opencove'), 'utf8')).toContain(
        '__OPENCOVE_CLI_WRAPPER__',
      )
    },
    90_000,
  )
})
