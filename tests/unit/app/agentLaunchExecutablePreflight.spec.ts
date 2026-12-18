// @vitest-environment node
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  assertAgentExecutablePresent,
  locateLikeExecvp,
} from '../../../src/app/main/controlSurface/handlers/agentLaunchExecutablePreflight'

let dir = ''
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'cove-preflight-'))
  await writeFile(join(dir, 'codex'), '#!/bin/sh\n')
  await chmod(join(dir, 'codex'), 0o755)
  await writeFile(join(dir, 'plain'), 'not executable')
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

const spawn = (command: string, PATH: string, runtimeKind: 'posix' | 'wsl' = 'posix') => ({
  command,
  env: { PATH },
  cwd: dir,
  runtimeKind,
})

it.skipIf(process.platform === 'win32')('finds a command the way execvp does', async () => {
  expect(await locateLikeExecvp('codex', `/nonexistent:${dir}`, dir)).toBe(join(dir, 'codex'))
  expect(await locateLikeExecvp('plain', dir, dir)).toBeNull()
  expect(await locateLikeExecvp(join(dir, 'codex'), '', '/')).toBe(join(dir, 'codex'))
  expect(await locateLikeExecvp('./codex', '', dir)).toBe(join(dir, 'codex'))
  expect(await locateLikeExecvp('codex', '/nonexistent', dir)).toBeNull()
})

it.skipIf(process.platform === 'win32')(
  'refuses a direct launch whose program the spawn PATH lacks, naming the provider',
  async () => {
    await expect(
      assertAgentExecutablePresent({
        provider: 'codex',
        command: 'codex',
        spawn: spawn('codex', '/nonexistent'),
      }),
    ).rejects.toMatchObject({
      code: 'agent.launch_failed',
      details: { reason: 'executable_not_found', provider: 'codex', command: 'codex' },
    })
    await expect(
      assertAgentExecutablePresent({
        provider: 'codex',
        command: 'codex',
        spawn: spawn('codex', dir),
      }),
    ).resolves.toBeUndefined()
  },
)

it('leaves launches started through another program alone', async () => {
  for (const input of [
    { spawn: spawn('/bin/sh', '/nonexistent') },
    { spawn: spawn('codex', '/nonexistent', 'wsl') },
    { spawn: spawn('codex', '/nonexistent'), platform: 'win32' as const },
  ]) {
    await expect(
      assertAgentExecutablePresent({ provider: 'codex', command: 'codex', ...input }),
    ).resolves.toBeUndefined()
  }
})
