import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { encodeEventCursor } from '../../../src/shared/contracts/dto/eventStream'
import { afterEach, expect, vi } from 'vitest'
import type { CliIo } from '../../../src/app/cli/core/io'
import { run } from '../../../src/app/cli/core/run'
import { canonicalWords, commandWords, globals } from '../../../src/app/cli/core/args'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { commands } from '../../../src/app/cli/commands'
import { shellFlavour } from '../../../src/app/cli/core/shellFlavour'
import { decodeShellWords } from '../../../src/shared/utils/shellCommand'

/**
 * Every `next` command the CLI prints is one the CLI itself accepts. Checked after each test for
 * everything a fixture's CLI printed, in every spec that uses this fixture: the line is run with
 * the caller's environment and nothing to talk to. A line is refused when the CLI answers with a
 * usage error (exit 2) before it asks for anything outside itself (the Worker, a file, stdin);
 * such a `next` fails the test that printed it. A line that is not an `opencove` command, and a
 * line printed for PowerShell (the same words, rendered once at the exit), are not judged here.
 *
 * Every such line is also spelled canonically: no option value stands as a word that reads as an
 * option (`--title=--dry-run`, never `--title --dry-run`), so a reader who adds, drops or looks
 * for a flag word by word sees what the parser sees.
 */
const fixtures: Array<{ env: CliIo['env']; printed: () => string[]; foreignNext: boolean }> = []
const specs = { ...globals, ...Object.assign({}, ...commands.map(c => c.options)) }
/** Per environment and line: undefined when accepted, else the CLI's own usage error. */
const verdicts = new Map<string, string | undefined>()

function nextLines(value: unknown, found: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach(item => nextLines(item, found))
  } else if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === 'next' && Array.isArray(item)) {
        found.push(...item.filter((line): line is string => typeof line === 'string'))
      } else {
        nextLines(item, found)
      }
    }
  }
  return found
}

function printedJson(text: string): unknown[] {
  const whole = text.trim()
  if (!whole) {
    return []
  }
  try {
    return [JSON.parse(whole)]
  } catch {
    return whole.split('\n').flatMap(line => {
      try {
        return [JSON.parse(line)]
      } catch {
        return []
      }
    })
  }
}

/** The usage error the CLI answers its own line with, or undefined when it accepts it. */
export async function refusalOfOwnLine(
  line: string,
  env: CliIo['env'],
): Promise<string | undefined> {
  if (!line.startsWith('opencove ') || shellFlavour(env) !== 'posix') {
    return undefined
  }
  const words = decodeShellWords(line)
  if (!words) {
    return 'not a command line built from quoted words'
  }
  // Only a command that talks to the Worker is run here: it stops at its first request. One that
  // works on this machine (it starts a process) is never run by a test that merely printed it.
  if (!resolveCommandPath(commands, commandWords(words.slice(1), specs))?.connect) {
    return undefined
  }
  const key = JSON.stringify([env, line])
  if (verdicts.has(key)) {
    return verdicts.get(key)
  }
  let asked = false
  let err = ''
  const outside = async (): Promise<never> => {
    asked = true
    throw new Error('Nothing outside the CLI in this check.')
  }
  const code = await run(words.slice(1), {
    stdout: { write: () => {} },
    stderr: { write: text => void (err += text) },
    fetch: outside,
    now: Date.now,
    readStdinText: outside,
    readTextFile: outside,
    env,
  })
  const refusal = asked || code !== 2 ? undefined : err.trim().split('\n').at(-1)
  verdicts.set(key, refusal)
  return refusal
}

/** The line's words when a value in them reads as an option; undefined when it is canonical. */
export function looseSpelling(line: string, env: CliIo['env']): string[] | undefined {
  const words =
    line.startsWith('opencove ') && shellFlavour(env) === 'posix' && decodeShellWords(line)
  const command = words && resolveCommandPath(commands, commandWords(words.slice(1), specs))
  if (!words || !command) {
    return undefined
  }
  const written = words.slice(1)
  const canonical = canonicalWords(written, { ...globals, ...command.options }, command)
  return canonical.length === written.length ? undefined : canonical
}

afterEach(async () => {
  const refused: string[] = []
  const loose: string[] = []
  for (const fixture of fixtures.splice(0)) {
    if (fixture.foreignNext) {
      continue
    }
    for (const line of new Set(fixture.printed().flatMap(text => nextLines(printedJson(text))))) {
      // eslint-disable-next-line no-await-in-loop -- one CLI run at a time
      const refusal = await refusalOfOwnLine(line, fixture.env)
      if (refusal !== undefined) {
        refused.push(`${line}  =>  ${refusal}`)
      }
      const canonical = looseSpelling(line, fixture.env)
      if (canonical) {
        loose.push(`${line}  =>  ${canonical.join(' ')}`)
      }
    }
  }
  expect(refused, 'a printed `next` that the CLI itself refuses').toEqual([])
  expect(loose, 'a printed `next` whose option value reads as an option').toEqual([])
})
export const who = {
  kind: 'session-grant',
  scopeTier: 'interact',
  projectId: 'project-123456',
  spaceId: 'space-123456',
  nodeId: 'node-123456',
  sessionId: 'session-123456',
}
export const project = {
  id: who.projectId,
  name: 'Project',
  path: '/repo',
  activeSpaceId: who.spaceId,
}
export const space = { id: who.spaceId, name: 'Main', directoryPath: '/repo', nodes: [] }
export const node = {
  id: who.nodeId,
  projectId: who.projectId,
  spaceId: who.spaceId,
  kind: 'terminal',
  title: 'Shell',
  status: 'running',
}
/** `foreignNext`: the test's Worker double answers with `next` lines that are not CLI commands. */
export function identityFixture(inside = true, { foreignNext = false } = {}) {
  let out = '',
    err = ''
  const values: Record<string, unknown> = {
    'system.operations': { operations: CONTROL_SURFACE_OPERATIONS.map(({ id }) => ({ id })) },
    'system.capabilities': {
      features: {
        nodeLineageV1: true,
        boundedAgentSpawningV1: true,
        eventStreamV1: true,
        nodeNearPlacementV1: true,
        controlSurfaceInputsV2: true,
      },
    },
    'system.whoami': inside ? who : { kind: 'bearer', scopeTier: 'admin' },
    'project.list': { projects: [project] },
    'space.create': {
      projectId: project.id,
      spaceId: space.id,
      mountId: 'mount',
      space: { ...space, rect: { x: 0, y: 0, width: 420, height: 300 } },
    },
    'space.list': { projectId: project.id, spaces: [space] },
    'space.get': { projectId: project.id, space },
    'node.list': { nodes: [node] },
    'agent.list': { agents: [] },
    'node.get': { node },
    'node.create': { node: { ...node, frame: { x: 0, y: 0, width: 220, height: 260 } } },
  }
  const requests: { id: string; payload: Record<string, unknown> }[] = []
  const fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
    if (new URL(String(_url)).pathname === '/events') {
      const selection = JSON.parse(new URL(String(_url)).searchParams.get('selection')!)
      const cursor = (seq: number) => encodeEventCursor({ version: 1, epoch: 'e', seq, selection })
      const records = [
        { version: 1, type: 'stream.ready', cursor: cursor(1), selection, mode: 'live' },
        {
          version: 1,
          type: 'agent.state_changed',
          cursor: cursor(2),
          epoch: 'e',
          seq: 2,
          projectId: project.id,
          spaceId: space.id,
          snapshot: values['agent.get'],
          spawnedBy: null,
          lineageDepth: 1,
          lineageStatus: 'root',
        },
      ]
      return new Response(records.map(record => `data: ${JSON.stringify(record)}\n\n`).join(''), {
        headers: { 'content-type': 'text/event-stream' },
      })
    }
    const request = JSON.parse(String(init?.body))
    requests.push(request)
    return new Response(
      JSON.stringify({
        ok: true,
        value: Object.hasOwn(values, request.id) ? values[request.id] : {},
      }),
    )
  })
  const io: CliIo = {
    stdout: {
      write: s => {
        out += s
      },
    },
    stderr: {
      write: s => {
        err += s
      },
    },
    fetch,
    now: Date.now,
    readStdinText: vi.fn(),
    readTextFile: vi.fn(),
    env: {
      OPENCOVE_CONTROL_URL: 'http://fixture',
      OPENCOVE_CONTROL_TOKEN: 'secret',
      ...(inside
        ? {
            OPENCOVE_ENV: '1',
            OPENCOVE_NODE_ID: who.nodeId,
            OPENCOVE_SPACE_ID: who.spaceId,
            OPENCOVE_PROJECT_ID: who.projectId,
          }
        : {}),
    },
  }
  fixtures.push({ env: io.env, printed: () => [out, err], foreignNext })
  return {
    io,
    values,
    fetch,
    requests,
    out: () => out,
    err: () => err,
    error: () => JSON.parse(err.trim().split('\n').at(-1)!).error,
  }
}
