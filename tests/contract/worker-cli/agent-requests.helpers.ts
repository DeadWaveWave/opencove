import { execFile, spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { expect } from '@playwright/test'
import { rectsOverlap } from '../../../src/contexts/space/application/spaceSiblingOverlap'
import type { ListSpacesResult } from '../../../src/shared/contracts/dto'
import type {
  CreateNodeResult,
  ListNodesResult,
} from '../../../src/shared/contracts/dto/nodeControl'
import { withWorker, type Binding, type WorkerFixture } from './fixture'

export const projectId = 'request-project'
export const rect = (x: number, y: number, width: number, height: number) => ({
  x,
  y,
  width,
  height,
})

export const note = (id: string, title: string, x: number, y: number, text = '') => ({
  id,
  kind: 'note' as const,
  title,
  position: { x, y },
  width: 300,
  height: 200,
  task: { text },
})

/**
 * Wraps the shared agent stub so it first records the session grant its provider process holds.
 * The record is renamed into place, so a reader that sees the file sees all of it.
 */
export async function prepareRequestWorker(root: string) {
  const script = join(root, 'request-provider.mjs')
  await writeFile(
    script,
    `import { rename, writeFile } from 'node:fs/promises'
const names = ['OPENCOVE_CONTROL_URL', 'OPENCOVE_CONTROL_TOKEN', 'OPENCOVE_NODE_ID',
  'OPENCOVE_SESSION_ID', 'OPENCOVE_PROJECT_ID', 'OPENCOVE_SPACE_ID', 'OPENCOVE_ENV']
const grant = Object.fromEntries(names.filter(name => process.env[name]).map(name => [name, process.env[name]]))
const file = ${JSON.stringify(root)} + '/' + process.env.OPENCOVE_NODE_ID + '.grant.json'
await writeFile(file + '.tmp', JSON.stringify(grant), { mode: 0o600 })
await rename(file + '.tmp', file)
await import(${JSON.stringify(pathToFileURL(resolve('tests/support/agentRequestStub.mjs')).href)})
`,
  )
  return { OPENCOVE_TEST_AGENT_STUB_SCRIPT: script }
}

export type CliResult = {
  status: number
  stdout: string
  stderr: string
  json: () => Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  error: () => Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
}

export type CliCaller = {
  nodeId: string
  run: (args: string[], options?: { stdin?: string }) => Promise<CliResult>
}

function envWithout(prefix: string) {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith(prefix)),
  )
}

/** The built CLI as the process of one OpenCove node, using that node's genuine session grant. */
export async function callerForNode(worker: WorkerFixture, nodeId: string): Promise<CliCaller> {
  const path = join(worker.root, `${nodeId}.grant.json`)
  await expect
    .poll(() =>
      readFile(path, 'utf8').then(
        () => true,
        () => false,
      ),
    )
    .toBe(true)
  const grant = JSON.parse(await readFile(path, 'utf8')) as Record<string, string>
  return {
    nodeId,
    run(args, options = {}) {
      return new Promise(done => {
        const child = spawn(process.execPath, [resolve('out/cli/opencove.mjs'), ...args], {
          cwd: worker.workspace,
          env: { ...envWithout('OPENCOVE_'), ...grant },
          stdio: ['pipe', 'pipe', 'pipe'],
        })
        let stdout = ''
        let stderr = ''
        const timer = setTimeout(() => child.kill('SIGKILL'), 90_000)
        child.stdout.on('data', chunk => (stdout += chunk))
        child.stderr.on('data', chunk => (stderr += chunk))
        child.stdin.on('error', () => {})
        child.stdin.end(options.stdin ?? '')
        child.once('close', code => {
          clearTimeout(timer)
          done({
            status: code ?? -1,
            stdout,
            stderr,
            json: () => JSON.parse(stdout),
            error: () => JSON.parse(stderr).error,
          })
        })
      })
    },
  }
}

/** The person: the CLI with the profile directory and no session identity. */
export function personCli(worker: WorkerFixture, args: string[]): Promise<CliResult> {
  return new Promise(done => {
    const child = spawn(
      process.execPath,
      [resolve('out/cli/opencove.mjs'), '--user-data', worker.profile, ...args],
      { env: envWithout('OPENCOVE_'), stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', chunk => (stdout += chunk))
    child.stderr.on('data', chunk => (stderr += chunk))
    child.once('close', code =>
      done({
        status: code ?? -1,
        stdout,
        stderr,
        json: () => JSON.parse(stdout),
        error: () => JSON.parse(stderr).error,
      }),
    )
  })
}

export async function startAgent(
  worker: WorkerFixture,
  options: { title: string; spaceId: string; frame: ReturnType<typeof rect>; prompt?: string },
) {
  const result = await worker.invoke<CreateNodeResult>('node.create', {
    projectId,
    kind: 'agent',
    title: options.title,
    space: { kind: 'spaceId', spaceId: options.spaceId },
    frame: options.frame,
    data: { provider: 'claude-code', prompt: options.prompt ?? '' },
  })
  expect(result.node.sessionId, 'agent owns a real PTY').toBeTruthy()
  return { nodeId: result.node.id, sessionId: result.node.sessionId! }
}

export async function listSpaces(worker: WorkerFixture) {
  const { spaces } = await worker.invoke<ListSpacesResult>('space.list', { projectId }, 'query')
  return spaces
}

export async function spaceByName(worker: WorkerFixture, name: string) {
  return (await listSpaces(worker)).find(space => space.name === name)
}

export async function listNodes(worker: WorkerFixture) {
  return (await worker.invoke<ListNodesResult>('node.list', { projectId }, 'query')).nodes
}

export async function nodeByTitle(worker: WorkerFixture, title: string) {
  return (await listNodes(worker)).find(node => node.title === title)
}

export function expectDisjointSpaces(
  spaces: { name: string; rect: ReturnType<typeof rect> | null }[],
) {
  for (const [index, a] of spaces.entries()) {
    for (const b of spaces.slice(index + 1)) {
      if (a.rect && b.rect) {
        expect(rectsOverlap(a.rect, b.rect), `${a.name} and ${b.name} overlap`).toBe(false)
      }
    }
  }
}

export const MAIN = 'request-main'
export const REVIEW = 'request-review'

export type RequestWorkspace = {
  nodes?: unknown[]
  mainNodeIds?: string[]
  reviewNodeIds?: string[]
  settings?: Record<string, unknown>
  extraSpaces?: unknown[]
  /** Initialise the workspace as a git repository with branches main and feature/login. */
  git?: boolean
  /** Initial prompt of the agent "Builder": the stub answers it with "Stub reply to: <prompt>". */
  agentPrompt?: string
}

async function initGit(directory: string) {
  const run = promisify(execFile)
  const git = (...args: string[]) =>
    run('git', [
      '-C',
      directory,
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.test',
      ...args,
    ])
  await run('git', ['init', '-b', 'main', directory])
  await writeFile(join(directory, 'README.md'), 'Fixture\n')
  await git('add', 'README.md')
  await git('commit', '-m', 'Initial fixture')
  await git('branch', 'feature/login')
}

/**
 * A Worker whose project has Main (the agent "Builder" lives here) and Review (to its right), the
 * Control Level at operator, and the CLI available as Builder's genuine session grant.
 */
export async function withAgentRequest(
  workspace: RequestWorkspace,
  run: (context: { worker: WorkerFixture; agent: Binding; cli: CliCaller }) => Promise<void>,
  options: Parameters<typeof withWorker>[1] = {},
) {
  await withWorker(
    async worker => {
      if (workspace.git) {
        await initGit(worker.workspace)
      }
      await worker.seed(
        projectId,
        workspace.nodes ?? [],
        [
          {
            id: MAIN,
            name: 'Main',
            directoryPath: worker.workspace,
            nodeIds: workspace.mainNodeIds ?? [],
            rect: rect(0, 0, 2000, 1200),
          },
          {
            id: REVIEW,
            name: 'Review',
            directoryPath: worker.workspace,
            nodeIds: workspace.reviewNodeIds ?? [],
            rect: rect(2400, 0, 1000, 800),
          },
          ...(workspace.extraSpaces ?? []),
        ],
        {
          agentControlLevel: 'operator',
          agentFullAccess: false,
          defaultProvider: 'claude-code',
          ...workspace.settings,
        },
      )
      const agent = await startAgent(worker, {
        title: 'Builder',
        spaceId: MAIN,
        frame: rect(40, 40, 700, 500),
        prompt: workspace.agentPrompt,
      })
      await run({ worker, agent, cli: await callerForNode(worker, agent.nodeId) })
    },
    { agentSessionScenario: 'claude-prompt-strict', prepare: prepareRequestWorker, ...options },
  )
}

/** Every setting's effective value (defaults included), read as the bearer-authenticated person. */
export async function persistedSettings(worker: WorkerFixture) {
  const { settings } = await worker.invoke<{ settings: { key: string; value: unknown }[] }>(
    'settings.list',
    null,
    'query',
  )
  return Object.fromEntries(settings.map(setting => [setting.key, setting.value]))
}

export async function persistedProject(worker: WorkerFixture) {
  const { state } = await worker.invoke<{
    state: { workspaces: { id: string; name: string; spaceArchiveRecords?: unknown[] }[] }
  }>('sync.state', null, 'query')
  return state.workspaces.find(project => project.id === projectId)!
}

/** Splits a printed `opencove …` command the way a shell would, for commands taken from `next`. */
export function argvOfNext(command: string): string[] {
  const words = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map(
    match => match[1] ?? match[2] ?? match[3],
  )
  expect(words[0]).toBe('opencove')
  return words.slice(1)
}

type Frame = { x: number; y: number; width: number; height: number }

/** Placement gap the Worker leaves between neighbouring windows; `--near` must land within this. */
export const ADJACENT_GAP = 120

/** `candidate` does not overlap `anchor` and touches one of its edges within one gap (not diagonal). */
export function expectAdjacent(candidate: Frame, anchor: Frame, maxGap = ADJACENT_GAP) {
  expect(rectsOverlap(candidate, anchor), 'the new node overlaps the caller').toBe(false)
  const horizontalGap = Math.max(
    candidate.x - (anchor.x + anchor.width),
    anchor.x - (candidate.x + candidate.width),
  )
  const verticalGap = Math.max(
    candidate.y - (anchor.y + anchor.height),
    anchor.y - (candidate.y + candidate.height),
  )
  expect(
    Math.max(horizontalGap, verticalGap),
    `the new node sits beyond one gap from the caller (${JSON.stringify({ candidate, anchor })})`,
  ).toBeLessThanOrEqual(maxGap)
  expect(Math.min(horizontalGap, verticalGap)).toBeLessThanOrEqual(0)
}
