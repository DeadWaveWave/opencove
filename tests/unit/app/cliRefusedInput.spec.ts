// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import type { CliIo } from '../../../src/app/cli/core/io'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerOperation } from '../../../src/app/main/controlSurface/registerOperation'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { ControlSurfaceInvokeRequest } from '../../../src/shared/contracts/controlSurface'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import { createAppError } from '../../../src/shared/errors/appError'

// The exit code of `api call` says who has to act: 2, the input was refused before the operation
// started; 1, the operation itself refused or failed.

/** `opencove api call` against the real input checks; every handler that starts reports not found. */
async function call(id: string, input: unknown) {
  const surface = createControlSurface()
  const operation = CONTROL_SURFACE_OPERATIONS.find(candidate => candidate.id === id)!
  const handle = vi.fn(() => {
    throw createAppError('session.not_found', { debugMessage: 'Session not found.' })
  })
  registerOperation(
    surface,
    operation as never,
    {
      handle,
      defaultErrorCode: 'common.unexpected',
    } as never,
  )
  let stderr = ''
  const io = {
    stdout: { write: vi.fn() },
    stderr: { write: (text: string) => void (stderr += text) },
    env: { OPENCOVE_CONTROL_URL: 'http://fake', OPENCOVE_CONTROL_TOKEN: 'fake' },
    fetch: (async (_url, init) =>
      new Response(
        JSON.stringify(
          await surface.invoke(
            { now: () => new Date() } as ControlSurfaceContext,
            JSON.parse(String(init?.body)) as ControlSurfaceInvokeRequest,
          ),
        ),
      )) as typeof fetch,
    now: Date.now,
    readTextFile: vi.fn(),
    readStdinText: vi.fn(),
  } as CliIo
  const exit = await run(['api', 'call', id, '--input', JSON.stringify(input)], io)
  return { exit, started: handle.mock.calls.length > 0, error: JSON.parse(stderr).error }
}

const uri = 'file:///example/a.txt'
const revision = { expectedUpdatedAt: 'yesterday', value: { enabled: true } }

it.each([
  [
    'session.stopNode',
    { nodeId: 'n', sessionId: 's', agentOnly: true },
    'common.invalid_input',
    'Invalid input for session.stopNode: agentOnly is no longer supported; agent stop closes the window (node.delete).',
  ],
  [
    'session.stopNode',
    { nodeId: 'n' },
    'common.invalid_input',
    'Invalid input for session.stopNode: sessionId: expected string',
  ],
  ['plugin.details', { pluginId: '' }, 'plugin.operation_failed', 'Invalid plugin id.'],
  [
    'worker.webAccess.setSettings',
    revision,
    'worker.unavailable',
    'Invalid Worker configuration revision.',
  ],
  // An answer for the active project would be an answer for another project than the caller meant.
  ...['space.list', 'worktree.list'].flatMap((id): [string, unknown, string, string][] => [
    [id, ['project-x'], 'common.invalid_input', `Invalid input for ${id}: input: expected object`],
    [
      id,
      { projectId: 5 },
      'common.invalid_input',
      `Invalid input for ${id}: projectId: expected string`,
    ],
    ...['', '  '].map((projectId): [string, unknown, string, string] => [
      id,
      { projectId },
      'common.invalid_input',
      `Invalid input for ${id}: projectId: must not be blank; omit it for the active project`,
    ]),
    [
      id,
      { project: 'p1' },
      'common.invalid_input',
      `Invalid input for ${id}: project: Unknown key "project". Did you mean "projectId"? Allowed keys: projectId`,
    ],
  ]),
  ...['filesystem.readDirectory', 'filesystem.readFileText'].flatMap(id => {
    const [limit, max] = id.endsWith('Text') ? ['maxBytes', 1048576] : ['maxEntries', 1000]
    return ['', 'InMount'].flatMap((where): [string, unknown, string, string][] => [
      [
        `${id}${where}`,
        { mountId: 'm', uri, [limit]: 'many' },
        'common.invalid_input',
        `Invalid input for ${id}${where}: ${limit}: expected number`,
      ],
      [
        `${id}${where}`,
        { mountId: 'm', uri, [limit]: 0 },
        'common.invalid_input',
        `Invalid input for ${id}${where}: File read limit must be an integer between 1 and ${max}.`,
      ],
    ])
  }),
])('exits 2 for input that %s refuses: %j', async (id, input, code, message) => {
  const { exit, started, error } = await call(id, input)

  expect(started).toBe(false)
  expect(exit).toBe(2)
  expect(error).toMatchObject({ code, message })
  expect(error.details.issues).toHaveLength(1)
})

it.each(['space.list', 'worktree.list'])(
  'starts %s for the active project without a project ID',
  async id => {
    for (const input of [null, {}, { projectId: null }]) {
      // eslint-disable-next-line no-await-in-loop -- One CLI run per input.
      expect((await call(id, input)).started).toBe(true)
    }
  },
)

it('exits 1 for what the operation itself refuses', async () => {
  const { exit, started, error } = await call('session.stopNode', { nodeId: 'n', sessionId: 's' })

  expect(started).toBe(true)
  expect(exit).toBe(1)
  expect(error).toMatchObject({ code: 'session.not_found' })
})
