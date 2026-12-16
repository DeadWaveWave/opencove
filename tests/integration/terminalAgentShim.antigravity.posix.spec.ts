// @vitest-environment node
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createAntigravityHookChannel } from '../../src/app/main/controlSurface/agentHook/antigravityHookChannel'
import { TerminalAgentInvocationRegistry } from '../../src/contexts/agent/application/TerminalAgentInvocationRegistry'
import type { AgentLaunchArtifactRoot } from '../../src/contexts/agent/infrastructure/providers/shared/AgentLaunchArtifactFile'
import { AntigravityAgentProviderContribution } from '../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityAgentProviderContribution'
import { TerminalAgentActivityEnvironmentService } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityEnvironmentService'
import { TerminalAgentActivityGateway } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentActivityGateway'
import { TerminalAgentTelemetryAssetStore } from '../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentTelemetryAssetStore'
import type { TerminalSessionMetadataEvent } from '../../src/shared/contracts/dto'

const CONVERSATION_ID = '6d1f3a2b-8c4e-4f5a-9b6c-7d8e9f0a1b2c'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup()
  }
})

// Stands in for agy 1.5.32: echoes its argv and OSC switch, and runs the `title` command of a
// `--settings` file through `sh -c` with the session JSON on stdin, as the real binary does.
function fakeAgySource(): string {
  return `#!${process.execPath}
const { readFileSync } = require('node:fs')
const { execFileSync } = require('node:child_process')
const args = process.argv.slice(2)
console.log('ARGS=' + args.map(argument => '<' + argument + '>').join(''))
console.log('OSC=' + (process.env.AGY_CLI_OSC7501 || ''))
const settings = args.find(argument => argument.startsWith('--settings='))
if (settings) {
  const title = JSON.parse(readFileSync(settings.slice('--settings='.length), 'utf8')).title
  const session = JSON.stringify({ conversation_id: ${JSON.stringify(CONVERSATION_ID)}, cwd: process.cwd() })
  console.log('TITLE=' + execFileSync('sh', ['-c', title.command], { input: session, encoding: 'utf8' }).trim())
}
process.exit(23)
`
}

function run(
  command: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: options.env })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += String(chunk)))
    child.stderr.on('data', chunk => (stderr += String(chunk)))
    child.once('error', reject)
    child.once('close', code => resolve({ code, stdout, stderr }))
  })
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'opencove-agy-shim-'))
  cleanups.push(async () => await rm(root, { recursive: true, force: true }))
  const realBin = join(root, 'real bin')
  await mkdir(realBin)
  await writeFile(join(realBin, 'agy'), fakeAgySource())
  await chmod(join(realBin, 'agy'), 0o700)

  const channel = createAntigravityHookChannel()
  cleanups.push(async () => await channel.dispose())
  const provider = new AntigravityAgentProviderContribution({
    channel,
    artifactRoot: join(root, 'launch') as AgentLaunchArtifactRoot,
    runtimeExecutable: process.execPath,
    runtimePlatform: process.platform,
    userSettingsPath: join(root, 'no-user-settings.json'),
  })
  const registry = new TerminalAgentInvocationRegistry()
  const metadata: TerminalSessionMetadataEvent[] = []
  registry.onMetadata(event => metadata.push(event))
  const gateway = new TerminalAgentActivityGateway({
    registry,
    resolveHookInjection: () => provider.hookInjection,
  })
  cleanups.push(async () => await gateway.dispose())
  const assets = new TerminalAgentTelemetryAssetStore({
    parentDirectory: join(root, 'assets'),
    runtimeExecutable: process.execPath,
    platform: process.platform,
  })
  cleanups.push(async () => await assets.dispose())
  const service = new TerminalAgentActivityEnvironmentService({
    assets,
    gateway,
    inheritedPath: process.env.PATH ?? '',
    inheritedShell: '/bin/bash',
    platform: process.platform,
  })
  const prepared = await service.prepare({
    args: [],
    command: '/bin/bash',
    cwd: root,
    environment: { ...process.env },
    interactiveShell: true,
  })
  cleanups.push(async () => await prepared.dispose())
  prepared.commit('pty-agy')
  const published = await assets.ensure()
  const typeAgy = async (args: readonly string[]) =>
    await run('agy', args, {
      cwd: root,
      env: {
        ...prepared.environment,
        PATH: `${published.shimDirectory}:${realBin}:/usr/bin:/bin`,
      },
    })
  return { metadata, typeAgy }
}

describe.skipIf(process.platform === 'win32')('terminal-typed agy', () => {
  it('adopts an interactive session: OSC 7501 on, conversation bound, exit reported', async () => {
    const { metadata, typeAgy } = await fixture()

    const result = await typeAgy(['--model', 'gemini-3-pro'])

    expect(result.code).toBe(23)
    const settingsPath = /ARGS=<--settings=([^>]+)><--model><gemini-3-pro>\n/u.exec(
      result.stdout,
    )?.[1]
    expect(settingsPath).toMatch(/settings\.json$/u)
    expect(result.stdout).toContain('OSC=on\n')
    expect(result.stdout).toContain('TITLE=agy\n')
    await vi.waitFor(() => {
      expect(
        metadata.some(
          event =>
            event.resumeSessionId === CONVERSATION_ID &&
            event.terminalAgentActivity?.provider === 'antigravity',
        ),
      ).toBe(true)
      expect(metadata.at(-1)?.terminalAgentActivity).toMatchObject({
        provider: 'antigravity',
        phase: 'exited',
      })
      expect(existsSync(settingsPath!)).toBe(false)
    })
  })

  it('runs a subcommand exactly as typed', async () => {
    const { typeAgy } = await fixture()

    const result = await typeAgy(['conversations', 'list'])

    expect(result).toMatchObject({ code: 23, stdout: 'ARGS=<conversations><list>\nOSC=\n' })
  })

  it('keeps OSC 7501 but adds nothing when the user passes their own settings', async () => {
    const { metadata, typeAgy } = await fixture()

    const result = await typeAgy(['--settings', '{"theme":"dark"}'])

    expect(result).toMatchObject({
      code: 23,
      stdout: 'ARGS=<--settings><{"theme":"dark"}>\nOSC=on\n',
    })
    expect(metadata.some(event => event.resumeSessionId)).toBe(false)
  })
})
