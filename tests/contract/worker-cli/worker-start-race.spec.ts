import { spawn, type ChildProcess } from 'node:child_process'
import { chmod, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, test } from '@playwright/test'

async function exists(file: string): Promise<boolean> {
  return await stat(file).then(
    () => true,
    () => false,
  )
}

async function electronBinary(): Promise<string> {
  const imported = (await import('electron')) as unknown as { default?: unknown }
  return String(imported.default)
}

function startWorker(
  binary: string,
  userData: string,
  root: string,
  token: string,
  env: Record<string, string> = {},
  extraArgs: string[] = [],
) {
  const logs: string[] = []
  const child = spawn(
    binary,
    [
      path.resolve('out/main/worker.js'),
      '--hostname',
      '127.0.0.1',
      '--port',
      '0',
      `--token=${token}`,
      '--user-data',
      userData,
      '--approve-root',
      root,
      ...extraArgs,
    ],
    {
      env: {
        ...process.env,
        NODE_ENV: 'test',
        ELECTRON_RUN_AS_NODE: '1',
        ...env,
        ...(process.platform === 'linux' ? { ELECTRON_DISABLE_SANDBOX: '1' } : {}),
        HOME: root,
        USERPROFILE: root,
      },
      stdio: 'pipe',
      windowsHide: true,
    },
  )
  child.stdout.on('data', chunk => logs.push(String(chunk)))
  child.stderr.on('data', chunk => logs.push(String(chunk)))
  const exited = new Promise<number | null>(resolve => child.once('exit', code => resolve(code)))
  return { child, logs, exited }
}

async function stop(child: ChildProcess, exited: Promise<number | null>) {
  if (child.exitCode === null) {
    child.kill('SIGTERM')
  }
  const forced = setTimeout(() => child.kill('SIGKILL'), 20_000)
  await exited
  clearTimeout(forced)
}

test('a Worker that loses the start race waits for the winner and prints its connection', async () => {
  test.skip(process.platform === 'win32', 'the winner is slowed through its login shell capture')
  const root = await mkdtemp(path.join(tmpdir(), 'opencove-worker-race-'))
  const userData = path.join(root, 'profile')
  const binary = await electronBinary()
  // The winner captures its login shell environment after taking the lock and before it listens;
  // a shell that stalls keeps that window open for the capture timeout (about two seconds). Test mode skips the capture, so the winner runs as production.
  const slowShell = path.join(root, 'slow-shell.sh')
  await writeFile(slowShell, '#!/bin/sh\nsleep 5\n')
  await chmod(slowShell, 0o755)
  const winner = startWorker(binary, userData, root, 'winner-token', {
    SHELL: slowShell,
    NODE_ENV: 'production',
  })
  let loser: ReturnType<typeof startWorker> | null = null
  try {
    // The winner holds the owner lock from its first moments but publishes its connection only
    // once its control surface is listening.
    await expect
      .poll(async () => await exists(path.join(userData, 'opencove-worker.lock')), {
        timeout: 30_000,
        intervals: [5],
      })
      .toBe(true)
    expect(await exists(path.join(userData, 'worker-control-surface.json'))).toBe(false)

    loser = startWorker(binary, userData, root, 'loser-token')
    expect(await loser.exited, loser.logs.join('')).toBe(0)

    const printed = JSON.parse(
      loser.logs
        .join('')
        .split('\n')
        .find(line => line.startsWith('{')) ?? 'null',
    )
    expect(printed).toMatchObject({
      hostname: '127.0.0.1',
      token: 'winner-token',
      pid: winner.child.pid,
      alreadyRunning: true,
    })
    expect(winner.child.exitCode).toBeNull()
  } finally {
    if (loser) {
      await stop(loser.child, loser.exited)
    }
    await stop(winner.child, winner.exited)
    await rm(root, { recursive: true, force: true })
  }
})

for (const launcher of ['desktop', 'managed'] as const) {
  test(`a ${launcher}-started Worker that loses the start race refuses at once`, async () => {
    test.skip(process.platform === 'win32', 'the winner is slowed through its login shell capture')
    const root = await mkdtemp(path.join(tmpdir(), 'opencove-worker-race-'))
    const userData = path.join(root, 'profile')
    const binary = await electronBinary()
    const slowShell = path.join(root, 'slow-shell.sh')
    await writeFile(slowShell, '#!/bin/sh\nsleep 5\n')
    await chmod(slowShell, 0o755)
    const winner = startWorker(binary, userData, root, 'winner-token', {
      SHELL: slowShell,
      NODE_ENV: 'production',
    })
    let loser: ReturnType<typeof startWorker> | null = null
    try {
      await expect
        .poll(async () => await exists(path.join(userData, 'opencove-worker.lock')), {
          timeout: 30_000,
          intervals: [5],
        })
        .toBe(true)
      loser = startWorker(binary, userData, root, 'loser-token', {}, [`--started-by=${launcher}`])
      expect(await loser.exited, loser.logs.join('')).toBe(1)
      // Had it waited, the winner would have published by now; it exits while the winner is mid-start.
      expect(await exists(path.join(userData, 'worker-control-surface.json'))).toBe(false)
      expect(loser.logs.join('')).toContain('refusing replacement')
    } finally {
      if (loser) {
        await stop(loser.child, loser.exited)
      }
      await stop(winner.child, winner.exited)
      await rm(root, { recursive: true, force: true })
    }
  })
}
