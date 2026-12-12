import { expect } from '@playwright/test'
import { resolve } from 'node:path'
import { createIsolatedProcessEnv } from '../../scripts/lib/isolatedProcessEnvironment.mjs'
import { runCommand } from '../../src/platform/process/runCommand'

export interface PersonCliRun {
  exitCode: number | null
  stdout: string
  stderr: string
}

/**
 * Run the built `opencove` CLI the way a person does in their own shell: no session grant, the
 * profile's control surface found through OPENCOVE_USER_DATA_DIR. Arguments go straight to the
 * process (no shell), so quoting is the same on every platform.
 */
export async function runPersonCli(
  userDataDir: string,
  args: string[],
  cwd = resolve(__dirname, '../..'),
): Promise<PersonCliRun> {
  const execution = await runCommand(
    process.execPath,
    [resolve(__dirname, '../../out/cli/opencove.mjs'), ...args],
    cwd,
    {
      timeoutMs: 30_000,
      captureMaxBytes: 1024 * 1024,
      env: createIsolatedProcessEnv({ OPENCOVE_USER_DATA_DIR: userDataDir }),
    },
  )
  return { exitCode: execution.exitCode, stdout: execution.stdout, stderr: execution.stderr }
}

/** Run the CLI as a person and return its JSON result; the command must succeed. */
export async function personCli(
  userDataDir: string,
  args: string[],
  cwd?: string,
): Promise<Record<string, unknown>> {
  const run = await runPersonCli(userDataDir, args, cwd)
  expect(run.exitCode, `opencove ${args.join(' ')}\n${run.stderr}`).toBe(0)
  return JSON.parse(run.stdout) as Record<string, unknown>
}
