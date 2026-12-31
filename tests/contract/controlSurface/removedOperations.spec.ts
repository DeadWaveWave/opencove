// @vitest-environment node
import { expect, it } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerControlSurfaceHandlers } from '../../../src/app/main/controlSurface/registerControlSurfaceHandlers'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'

/** The request the Web client and the scripts of 0.6.0 and 0.7.0 send. */
const REQUEST = {
  kind: 'query',
  id: 'gitWorktree.suggestNames',
  payload: {
    provider: 'codex',
    cwd: '/repo',
    spaceName: 'Review',
    spaceNotes: null,
    tasks: [{ title: 'Retry', requirement: 'Add a retry' }],
    model: null,
  },
} as const
const NEVER_EXISTED = 'gitWorktree.neverExisted'

function worker() {
  const surface = createControlSurface()
  registerControlSurfaceHandlers(surface, {
    approvedWorkspaces: { isPathApproved: async () => true },
    ptyRuntime: {},
    plugins: { configureHost() {} },
    ptyStreamHub: { agentRuns: { registry: { onDispose() {} } } },
  } as unknown as Parameters<typeof registerControlSurfaceHandlers>[1])
  return surface
}
const context = { now: () => new Date() } as ControlSurfaceContext

it('answers a removed operation like one that never existed', async () => {
  const surface = worker()
  const [removed, unknown] = [
    await surface.invoke(context, REQUEST),
    await surface.invoke(context, { ...REQUEST, id: NEVER_EXISTED }),
  ]
  expect(removed).toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
  expect(JSON.stringify(removed)).toBe(
    JSON.stringify(unknown).replaceAll(NEVER_EXISTED, REQUEST.id),
  )
})

it('does not list or describe a removed operation', async () => {
  const surface = worker()
  const list = await surface.invoke(context, {
    kind: 'query',
    id: 'system.operations',
    payload: {},
  })
  const ids = JSON.stringify(list)
  expect(ids).toContain('"gitWorktree.create"')
  expect(ids).not.toContain(`"${REQUEST.id}"`)
  await expect(
    surface.invoke(context, {
      kind: 'query',
      id: 'system.operation.describe',
      payload: { id: REQUEST.id },
    }),
  ).resolves.toMatchObject({ ok: false, error: { code: 'common.invalid_input' } })
})
