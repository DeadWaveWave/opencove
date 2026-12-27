// @vitest-environment node
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createAntigravityHookChannel } from '../../src/app/main/controlSurface/agentHook/antigravityHookChannel'
import {
  ANTIGRAVITY_HOOK_NAME,
  AntigravityGlobalHookInstaller,
} from '../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityGlobalHookInstaller'
import type { ResidentContext } from '../../src/shared/runtime/agentHook/residentContext'
import type { TerminalSessionMetadataEvent } from '../../src/shared/contracts/dto'

const CONVERSATION_ID = '9c2e4a6b-1d3f-4b5a-8c7e-0f1a2b3c4d5e'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()))
})

// The hook input agy documents for SessionStart (camel case, https://antigravity.google/docs/hooks/).
function sessionStartInput(conversationId: string) {
  return JSON.stringify({
    conversationId,
    workspacePaths: ['/work/project'],
    transcriptPath: '/home/user/.gemini/antigravity/brain/transcript.jsonl',
    artifactDirectoryPath: '/home/user/.gemini/antigravity/brain',
    modelName: 'gemini-3-pro',
    lastUserInput: '',
    hookEventName: 'SessionStart',
    cwd: '/work/project',
    rootConversationId: conversationId,
  })
}

async function installHook() {
  const root = await mkdtemp(join(tmpdir(), 'opencove-agy-session-start-'))
  cleanups.push(async () => await rm(root, { recursive: true, force: true }))
  const hooksPath = join(root, 'hooks.json')
  const installer = new AntigravityGlobalHookInstaller({
    hooksPath,
    scriptDirectory: join(root, 'antigravity-hook'),
    runtimeExecutable: process.execPath,
    platform: process.platform,
  })
  expect(await installer.ensure()).toBe('installed')
  const hooks = JSON.parse(await readFile(hooksPath, 'utf8')) as Record<
    string,
    { SessionStart: Array<{ command: string }> }
  >
  return hooks[ANTIGRAVITY_HOOK_NAME]!.SessionStart[0]!.command
}

// agy runs a hook command through `sh` with the hook input on stdin.
async function runAsAgy(command: string, input: string, env: NodeJS.ProcessEnv) {
  const startedAt = performance.now()
  const child = spawn('sh', ['-c', command], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  child.stdout.setEncoding('utf8').on('data', chunk => (stdout += chunk))
  child.stdin.end(input)
  const exitCode = await new Promise<number | null>(resolve => child.on('close', resolve))
  return { exitCode, stdout, elapsedMs: performance.now() - startedAt }
}

async function createChannel(
  residentContext: ResidentContext,
  settings: { controlLevel: 'operator' } | null = { controlLevel: 'operator' },
) {
  const channel = createAntigravityHookChannel()
  cleanups.push(async () => await channel.dispose())
  channel.setResidentContextSettings?.(async () => settings)
  const reservation = await channel.reserveSpawn({ residentContext })
  const metadata: TerminalSessionMetadataEvent[] = []
  channel.onMetadata(event => metadata.push(event))
  reservation.commit('pty-1')
  return { reservation, metadata }
}

describe.skipIf(process.platform === 'win32')('agy global SessionStart hook', () => {
  it('does nothing in an agy that OpenCove did not start', async () => {
    const command = await installHook()

    const result = await runAsAgy(command, sessionStartInput(CONVERSATION_ID), {})

    expect(result).toMatchObject({ exitCode: 0, stdout: '{}\n' })
  })

  it('injects the resident primer as a system message and binds the conversation', async () => {
    const command = await installHook()
    const { reservation, metadata } = await createChannel({ nodeId: 'node-agy-1' })

    const result = await runAsAgy(command, sessionStartInput(CONVERSATION_ID), reservation.env!)

    expect(result.exitCode).toBe(0)
    const output = JSON.parse(result.stdout) as {
      injectSteps: Array<{ systemMessage: { systemMessage: string } }>
    }
    expect(output.injectSteps).toHaveLength(1)
    const primer = output.injectSteps[0]!.systemMessage.systemMessage
    expect(primer).toContain('node-agy-1')
    expect(primer).toContain('opencove')
    expect(metadata).toEqual([{ sessionId: 'pty-1', resumeSessionId: CONVERSATION_ID }])
  })

  it.each([
    ['the launch is not eligible for guidance', 'none' as const, { controlLevel: 'operator' }],
    ['guidance is turned off in Settings', { nodeId: 'node-agy-1' }, null],
  ] as const)('injects nothing when %s', async (_case, residentContext, settings) => {
    const command = await installHook()
    const { reservation, metadata } = await createChannel(
      residentContext,
      settings as { controlLevel: 'operator' } | null,
    )

    const result = await runAsAgy(command, sessionStartInput(CONVERSATION_ID), reservation.env!)

    expect(result).toMatchObject({ exitCode: 0, stdout: '{}\n' })
    expect(metadata).toEqual([{ sessionId: 'pty-1', resumeSessionId: CONVERSATION_ID }])
  })

  it('injects nothing for a forged token and still answers within the hook budget', async () => {
    const command = await installHook()
    const { reservation, metadata } = await createChannel({ nodeId: 'node-agy-1' })

    const result = await runAsAgy(command, sessionStartInput(CONVERSATION_ID), {
      ...reservation.env,
      OPENCOVE_ANTIGRAVITY_HOOK_TOKEN: 'forged',
    })

    expect(result).toMatchObject({ exitCode: 0, stdout: '{}\n' })
    expect(result.elapsedMs).toBeLessThan(4_000)
    expect(metadata).toEqual([])
  })

  it('answers a title refresh without the primer', async () => {
    const { reservation } = await createChannel({ nodeId: 'node-agy-1' })
    const env = reservation.env!

    const response = await fetch(env.OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT!, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-opencove-hook-token': env.OPENCOVE_ANTIGRAVITY_HOOK_TOKEN!,
      },
      body: JSON.stringify({ conversation_id: CONVERSATION_ID, cwd: '/work/project' }),
    })

    expect(response.status).toBe(204)
  })
})
