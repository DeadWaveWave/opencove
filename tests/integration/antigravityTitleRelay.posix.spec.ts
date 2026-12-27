// @vitest-environment node
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createTestAgentLaunchArtifactRoot } from '../support/agentLaunchArtifactRoot'
import { createAntigravityHookChannel } from '../../src/app/main/controlSurface/agentHook/antigravityHookChannel'
import { AgentLaunchArtifactScope } from '../../src/contexts/agent/application/services/AgentLaunchArtifactScope'
import { antigravityTitleRelaySource } from '../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityTitleRelay'
import { createAgentRelayInvocation } from '../../src/contexts/agent/infrastructure/providers/shared/AgentHookRelay'
import type { TerminalSessionMetadataEvent } from '../../src/shared/contracts/dto'

const CONVERSATION_ID = '0b5e2a4c-7f1d-4c8e-9a3b-2d6f8e1c4a70'
const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map(cleanup => cleanup()))
})

// The session JSON agy 1.5.32 writes to its title command, as captured from the real binary.
function agySession(conversationId: string) {
  return JSON.stringify({
    cwd: '/work/project',
    session_id: conversationId,
    conversation_id: conversationId,
    transcript_path: '/home/user/.gemini/antigravity/brain/transcript.jsonl',
    model: null,
    workspace: { current_dir: '/work/project', project_dir: '/work/project' },
    version: '1.5.32',
    product: 'antigravity',
    agent_state: 'idle',
    sandbox: { enabled: false },
    terminal_width: 80,
  })
}

async function createRelay(userTitleCommand: string | null) {
  const artifacts = new AgentLaunchArtifactScope()
  cleanups.push(async () => await artifacts.dispose())
  const relay = await createAgentRelayInvocation({
    artifactRoot: createTestAgentLaunchArtifactRoot(),
    name: 'antigravity',
    script: antigravityTitleRelaySource({ userTitleCommand, fallbackTitle: 'agy' }),
    runtimeExecutable: process.execPath,
    runtimePlatform: process.platform,
    artifacts,
  })
  return relay.shellCommand
}

// agy runs the title command through `sh -c` with its own environment and the session on stdin.
async function runAsAgy(shellCommand: string, input: string, env: NodeJS.ProcessEnv) {
  const startedAt = performance.now()
  const child = spawn('sh', ['-c', shellCommand], {
    env: { PATH: process.env.PATH, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  let stdout = ''
  child.stdout.setEncoding('utf8').on('data', chunk => (stdout += chunk))
  child.stdin.end(input)
  const exitCode = await new Promise<number | null>(resolve => child.on('close', resolve))
  return { exitCode, stdout, elapsedMs: performance.now() - startedAt }
}

async function createChannel() {
  const channel = createAntigravityHookChannel()
  cleanups.push(async () => await channel.dispose())
  const reservation = await channel.reserveSpawn()
  const metadata: TerminalSessionMetadataEvent[] = []
  const states: unknown[] = []
  channel.onMetadata(event => metadata.push(event))
  channel.onState(event => states.push(event))
  reservation.commit('pty-1')
  return { reservation, metadata, states }
}

// agy runs its title command through `sh -c` here; Windows (`cmd /c`) goes through the PowerShell launcher.
describe.skipIf(process.platform === 'win32')('Antigravity title relay', () => {
  it('binds the conversation through the real channel and prints the fallback title', async () => {
    const { reservation, metadata, states } = await createChannel()
    const shellCommand = await createRelay(null)

    const first = await runAsAgy(shellCommand, agySession(CONVERSATION_ID), reservation.env!)
    const again = await runAsAgy(shellCommand, agySession(CONVERSATION_ID), reservation.env!)

    expect(first).toMatchObject({ exitCode: 0, stdout: 'agy\n' })
    expect(again).toMatchObject({ exitCode: 0, stdout: 'agy\n' })
    expect(metadata).toEqual([{ sessionId: 'pty-1', resumeSessionId: CONVERSATION_ID }])
    expect(states).toEqual([])
  })

  it('binds nothing before agy has a conversation, or with a forged credential', async () => {
    const { reservation, metadata } = await createChannel()
    const shellCommand = await createRelay(null)

    await runAsAgy(shellCommand, agySession(''), reservation.env!)
    await runAsAgy(shellCommand, agySession(CONVERSATION_ID), {
      ...reservation.env,
      OPENCOVE_ANTIGRAVITY_HOOK_TOKEN: 'forged',
    })
    await runAsAgy(shellCommand, agySession('not-a-uuid'), reservation.env!)

    expect(metadata).toEqual([])
  })

  it("chains the user's own title command with the same session JSON", async () => {
    const { reservation, metadata } = await createChannel()
    const root = await mkdtemp(join(tmpdir(), 'opencove-agy-title-'))
    cleanups.push(async () => await rm(root, { recursive: true, force: true }))
    const script = join(root, 'title.mjs')
    await writeFile(
      script,
      [
        "let input = '';",
        "process.stdin.on('data', chunk => (input += chunk));",
        "process.stdin.on('end', () => {",
        '  const session = JSON.parse(input);',
        // The user's command keeps agy's environment, without OpenCove's relay credential.
        "  const leaked = process.env.OPENCOVE_ANTIGRAVITY_HOOK_TOKEN ? 'leaked' : 'clean';",
        "  const mode = process.env.ELECTRON_RUN_AS_NODE ? 'electron' : 'plain';",
        "  console.log(['mine', session.agent_state, leaked, mode].join(' '));",
        "  console.log('second line');",
        '});',
      ].join('\n'),
    )
    const shellCommand = await createRelay(`'${process.execPath}' '${script}'`)

    const result = await runAsAgy(shellCommand, agySession(CONVERSATION_ID), reservation.env!)

    expect(result.stdout).toBe('mine idle clean plain second line\n')
    expect(metadata).toEqual([{ sessionId: 'pty-1', resumeSessionId: CONVERSATION_ID }])
  })

  it('still prints a title promptly when the endpoint never answers', async () => {
    const server = createServer(() => undefined)
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => {
      server.closeAllConnections()
      await new Promise<void>(resolve => server.close(() => resolve()))
    })
    const { port } = server.address() as AddressInfo
    const shellCommand = await createRelay('sleep 5; echo too-late')

    const result = await runAsAgy(shellCommand, agySession(CONVERSATION_ID), {
      OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT: `http://127.0.0.1:${port}/hooks/antigravity`,
      OPENCOVE_ANTIGRAVITY_HOOK_TOKEN: 'token',
    })

    expect(result).toMatchObject({ exitCode: 0, stdout: 'agy\n' })
    expect(result.elapsedMs).toBeLessThan(4_000)
  })

  it('refuses to send the session anywhere but the loopback hook path', async () => {
    let requests = 0
    const server = createServer((_request, response) => {
      requests += 1
      response.end()
    })
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
    cleanups.push(async () => await new Promise<void>(resolve => server.close(() => resolve())))
    const { port } = server.address() as AddressInfo
    const shellCommand = await createRelay(null)

    for (const endpoint of [
      `http://127.0.0.1:${port}/hooks/claude`,
      `http://localhost:${port}/hooks/antigravity`,
      `http://127.0.0.1:${port}/hooks/antigravity?x=1`,
    ]) {
      const result = await runAsAgy(shellCommand, agySession(CONVERSATION_ID), {
        OPENCOVE_ANTIGRAVITY_HOOK_ENDPOINT: endpoint,
        OPENCOVE_ANTIGRAVITY_HOOK_TOKEN: 'token',
      })
      expect(result.stdout).toBe('agy\n')
    }
    expect(requests).toBe(0)
  })
})
