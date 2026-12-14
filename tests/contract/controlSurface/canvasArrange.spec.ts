// @vitest-environment node
import { describe, expect, it } from 'vitest'
import * as z from 'zod'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'
import { canvasArrangeOperation } from '../../../src/shared/contracts/controlSurface/operations/domains/canvas'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerNodeControlHandlers } from '../../../src/app/main/controlSurface/handlers/nodeControlHandlers'
import type { ControlSurfaceContext } from '../../../src/app/main/controlSurface/types'
import type { WorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'
import type { CanvasArrangeResult } from '../../../src/shared/contracts/dto/canvasArrange'
import {
  createInMemoryPersistenceStore,
  createMinimalState,
} from './controlSurfaceHttpServer.sessionStreaming.testUtils'

const ctx: ControlSurfaceContext = { now: () => new Date('2026-04-25T00:00:00.000Z') }

function note(id: string, x: number, y: number) {
  return {
    id,
    title: id,
    kind: 'note',
    position: { x, y },
    width: 300,
    height: 200,
    sessionId: null,
    status: null,
    startedAt: null,
    endedAt: null,
    exitCode: null,
    lastError: null,
    scrollback: null,
    agent: null,
    task: { text: 'Review' },
  }
}

async function createHarness(options: { nested?: boolean } = {}) {
  const store = createInMemoryPersistenceStore()
  const state = createMinimalState('/repo', 'project-1', 'space-1')
  const workspace = state.workspaces[0]!
  Object.assign(workspace, {
    nodes: [note('node-1', 13, 7), note('node-2', 90, 50), note('node-3', 600, 900)],
  })
  Object.assign(workspace.spaces[0]!, {
    nodeIds: ['node-3'],
    rect: { x: 560, y: 860, width: 400, height: 300 },
  })
  if (options.nested) {
    // "Research" holds two notes and a child Space "Later" with a note of its own.
    workspace.nodes.push(note('node-4', 1200, 1400), note('node-5', 1324, 1924))
    Object.assign(workspace.spaces[0]!, {
      nodeIds: ['node-3', 'node-4'],
      rect: { x: 560, y: 860, width: 1400, height: 1400 },
    })
    workspace.spaces.push({
      ...workspace.spaces[0]!,
      id: 'space-2',
      name: 'Later',
      parentSpaceId: 'space-1',
      nodeIds: ['node-5'],
      rect: { x: 1300, y: 1900, width: 420, height: 300 },
    })
  }
  const written = await store.writeAppState(state)
  expect(written.ok).toBe(true)
  const controlSurface = createControlSurface()
  registerNodeControlHandlers(controlSurface, {
    topology: {} as WorkerTopologyStore,
    getPersistenceStore: async () => store,
  })
  const arrange = async (payload: unknown) => {
    const result = await controlSurface.invoke(ctx, {
      kind: 'command',
      id: 'canvas.arrange',
      payload,
    })
    if (!result.ok) {
      return { error: result.error }
    }
    return { value: result.value as CanvasArrangeResult }
  }
  return { store, arrange }
}

describe('canvas.arrange', () => {
  it('declares an interact command that a session grant may call', () => {
    expect(getControlSurfaceOperation('canvas.arrange')).toBe(canvasArrangeOperation)
    expect(canvasArrangeOperation).toMatchObject({
      kind: 'command',
      scope: 'interact',
      contract: 'schema',
      availability: 'always',
    })
    expect(canvasArrangeOperation.errors).toEqual(expect.arrayContaining(['space.not_found']))
    expect(sessionGrantRule('canvas.arrange')).toEqual({ access: 'allow' })
  })

  it('exports a strict, representable wire schema and keeps cross-field rules in normalize', () => {
    const schema = z.toJSONSchema(canvasArrangeOperation.input, {
      io: 'input',
      unrepresentable: 'throw',
    })
    expect(schema).toMatchObject({
      type: 'object',
      additionalProperties: false,
      properties: {
        projectId: { type: 'string' },
        spaceId: { type: 'string' },
        dryRun: { type: 'boolean' },
        viewport: {
          type: 'object',
          additionalProperties: false,
          properties: {
            width: { type: 'number', exclusiveMinimum: 0 },
            height: { type: 'number', exclusiveMinimum: 0 },
          },
        },
      },
    })
    expect(canvasArrangeOperation.input.safeParse({ projectId: 'p', extra: 1 }).success).toBe(false)
    expect(canvasArrangeOperation.normalize({ projectId: ' p ', dryRun: true })).toEqual({
      projectId: 'p',
      dryRun: true,
    })
    for (const wire of [{}, { projectId: ' ' }, { spaceId: '' }]) {
      expect(() => canvasArrangeOperation.normalize(wire)).toThrow(
        expect.objectContaining({ code: 'common.invalid_input' }),
      )
    }
  })

  it('arranges the root canvas in one write and is a no-op when already arranged', async () => {
    const { store, arrange } = await createHarness()
    const before = await store.readAppStateRevision()

    const dry = await arrange({ projectId: 'project-1', dryRun: true })
    // A preview reports what WOULD change; nothing is written.
    expect(dry.value).toMatchObject({ changed: true, dryRun: true, revision: before })
    expect(dry.value?.nodes.length).toBeGreaterThan(0)
    // Counts let a caller report without reading every row; a dry run reports them too.
    expect(dry.value?.moved).toEqual({
      nodes: dry.value?.nodes.length,
      spaces: dry.value?.spaces.length,
    })
    for (const node of dry.value?.nodes ?? []) {
      expect(node).toMatchObject({
        changed: true,
        kind: expect.any(String),
        title: expect.any(String),
      })
    }
    expect(await store.readAppStateRevision()).toBe(before)

    const first = await arrange({ projectId: 'project-1' })
    expect(first.value).toMatchObject({
      changed: true,
      dryRun: false,
      projectId: 'project-1',
      spaceId: null,
      moved: dry.value?.moved,
      nodes: dry.value?.nodes,
      spaces: dry.value?.spaces,
      warnings: [],
    })
    expect(first.value?.revision).toBe(before + 1)
    expect(await store.readAppStateRevision()).toBe(before + 1)

    const settledPreview = await arrange({ projectId: 'project-1', dryRun: true })
    expect(settledPreview.value).toMatchObject({
      changed: false,
      dryRun: true,
      nodes: [],
      revision: before + 1,
    })

    const second = await arrange({ projectId: 'project-1' })
    expect(second.value).toMatchObject({
      changed: false,
      moved: { nodes: 0, spaces: 0 },
      nodes: [],
      spaces: [],
      revision: before + 1,
    })
  })

  it('arranges one space found by its id alone and refuses unknown targets', async () => {
    const { arrange } = await createHarness()
    const inSpace = await arrange({ spaceId: 'space-1' })
    expect(inSpace.value).toMatchObject({ projectId: 'project-1', spaceId: 'space-1' })
    for (const move of inSpace.value?.nodes ?? []) {
      expect(move.id).toBe('node-3')
    }

    expect((await arrange({ spaceId: 'space-missing' })).error?.code).toBe('space.not_found')
    expect((await arrange({ projectId: 'project-missing' })).error?.code).toBe(
      'common.invalid_input',
    )
  })

  it('moves a child Space and its members with the arranged parent, inside it', async () => {
    const { store, arrange } = await createHarness({ nested: true })

    const dry = await arrange({ spaceId: 'space-1', dryRun: true })
    const first = await arrange({ spaceId: 'space-1' })
    expect(first.value).toMatchObject({
      changed: true,
      nodes: dry.value?.nodes,
      spaces: dry.value?.spaces,
      warnings: [],
    })
    const child = first.value?.spaces.find(space => space.spaceId === 'space-2')
    const member = first.value?.nodes.find(node => node.id === 'node-5')
    expect(child?.rect).toMatchObject({ width: 420, height: 300 })
    expect(member && child && member.to.x - member.from.x).toBe((child?.rect.x ?? 0) - 1300)
    expect(first.value?.moved).toEqual({
      nodes: first.value?.nodes.length,
      spaces: first.value?.spaces.length,
    })

    const stored = await store.readAppState()
    const spaces = stored!.workspaces[0]!.spaces
    const parentRect = spaces.find(space => space.id === 'space-1')!.rect!
    const childRect = spaces.find(space => space.id === 'space-2')!.rect!
    expect(childRect.x).toBeGreaterThanOrEqual(parentRect.x)
    expect(childRect.y).toBeGreaterThanOrEqual(parentRect.y)
    expect(childRect.x + childRect.width).toBeLessThanOrEqual(parentRect.x + parentRect.width)
    expect(childRect.y + childRect.height).toBeLessThanOrEqual(parentRect.y + parentRect.height)
    expect(spaces.find(space => space.id === 'space-2')).toMatchObject({
      parentSpaceId: 'space-1',
      nodeIds: ['node-5'],
    })

    expect((await arrange({ spaceId: 'space-1' })).value).toMatchObject({ changed: false })
    expect((await arrange({ projectId: 'project-1' })).value?.warnings).toEqual([])
  })
})
