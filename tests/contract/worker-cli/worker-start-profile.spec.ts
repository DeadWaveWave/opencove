import { spawn, spawnSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'

async function exists(file: string): Promise<boolean> {
  return await stat(file).then(
    () => true,
    () => false,
  )
}

test('worker start without --user-data starts the channel profile once and leaves the other untouched', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'opencove-e2e-worker-profile-'))
  const home = path.join(root, 'home')
  // Electron's appData on each platform: macOS reads it from HOME, Windows from APPDATA and Linux
  // from XDG_CONFIG_HOME. The CLI resolves it the same way.
  const appData =
    process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : path.join(root, 'appdata')
  const stable = path.join(appData, 'opencove')
  const dev = path.join(appData, 'opencove-dev')
  await mkdir(stable, { recursive: true })
  await mkdir(dev, { recursive: true })
  await mkdir(home, { recursive: true })

  const env: NodeJS.ProcessEnv = { ...process.env }
  for (const key of Object.keys(env)) {
    if (key.startsWith('OPENCOVE_')) {
      delete env[key]
    }
  }
  const options = {
    env: {
      ...env,
      HOME: home,
      USERPROFILE: home,
      ...(process.platform === 'darwin' ? {} : { XDG_CONFIG_HOME: appData, APPDATA: appData }),
      OPENCOVE_DEV_USE_SHARED_USER_DATA: '1',
      NODE_ENV: 'test',
    },
    windowsHide: true,
  }
  const start = [path.resolve('out/cli/opencove.mjs'), 'worker', 'start']
  const child = spawn(process.execPath, [...start, '--stream-progress'], {
    ...options,
    stdio: 'pipe',
  })
  const logs: string[] = []
  child.stdout.on('data', chunk => logs.push(String(chunk)))
  child.stderr.on('data', chunk => logs.push(String(chunk)))
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()))

  const connectionFile = path.join(stable, 'worker-control-surface.json')
  try {
    await expect
      .poll(async () => await exists(connectionFile), { timeout: 60_000, message: logs.join('') })
      .toBe(true)
    expect(await readdir(dev)).toEqual([])

    const { pid, port, token } = JSON.parse(await readFile(connectionFile, 'utf8'))
    const worker = { pid, port, userDataPath: stable }
    const running = { status: 'running', started: false, reason: 'already_running', worker }
    const second = spawnSync(process.execPath, start, { ...options, encoding: 'utf8' })
    expect(second.status, second.stderr).toBe(0)
    expect(JSON.parse(second.stdout)).toMatchObject(running)
    expect(second.stdout + second.stderr).not.toContain(token)
    const other = spawnSync(process.execPath, [...start, '--port', '0'], {
      ...options,
      encoding: 'utf8',
    })
    expect(other.status, other.stderr).toBe(1)
    expect(other.stdout).toBe('')
    expect(JSON.parse(other.stderr).error).toMatchObject({
      code: 'worker.already_running',
      details: { ...running, notApplied: ['--port'] },
    })
    expect(child.exitCode).toBeNull()
  } finally {
    child.kill('SIGTERM')
    const forced = setTimeout(() => child.kill('SIGKILL'), 20_000)
    await exited
    clearTimeout(forced)
    await rm(root, { recursive: true, force: true })
  }
})
