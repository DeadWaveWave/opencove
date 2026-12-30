// @vitest-environment node
import { expect, it } from 'vitest'
import * as z from 'zod'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'

const documented: Record<string, [string[], string[]]> = {
  'canvas.focus': [['target'], ['target']],
  'node.delete': [
    [
      'nodeId',
      'nodeIds',
      'dryRun',
      'includingSelf',
      'expectedKinds',
      'expectedState',
      'expectedTitles',
      'expectedSpaceIds',
    ],
    [],
  ],
  'node.get': [['nodeId'], ['nodeId']],
  'node.list': [['space', 'projectId', 'kind', 'spawnedByNodeId'], []],
  'node.update': [
    [
      'kind',
      'nodeId',
      'title',
      'frame',
      'data',
      'allowOverlap',
      'labelColorOverride',
      'dryRun',
      'expectedKinds',
      'expectedState',
      'expectedTitles',
      'expectedSpaceIds',
    ],
    ['kind', 'nodeId'],
  ],
  'project.remove': [['projectId', 'dryRun', 'includingSelf'], ['projectId']],
  'project.rename': [
    ['projectId', 'name'],
    ['projectId', 'name'],
  ],
  'space.get': [['spaceId'], ['spaceId']],
  'space.list': [['projectId'], []],
  'space.listArchived': [['projectId'], ['projectId']],
  'worktree.archive': [['spaceId', 'force', 'deleteBranch'], ['spaceId']],
  'worktree.create': [['spaceId', 'name', 'base', 'branch', 'keepSpaceName'], ['spaceId']],
  'worktree.list': [['projectId'], []],
}
interface JsonSchema {
  type?: string | string[]
  const?: unknown
  properties?: Record<string, JsonSchema>
  required?: string[]
  anyOf?: JsonSchema[]
  oneOf?: JsonSchema[]
}
function objectShapes(schema: JsonSchema): JsonSchema[] {
  return schema.type === 'object'
    ? [schema]
    : (schema.anyOf ?? schema.oneOf ?? []).flatMap(objectShapes)
}
function exported(id: string): JsonSchema {
  const op = getControlSurfaceOperation(id)
  if (op?.contract !== 'schema') {
    throw new Error(`Missing schema: ${id}`)
  }
  return z.toJSONSchema(op.input, { io: 'input', unrepresentable: 'throw' }) as JsonSchema
}
for (const [id, [properties, required]] of Object.entries(documented)) {
  it(`${id} exports documented properties and required fields`, () => {
    const shapes = objectShapes(exported(id))
    expect(shapes).toHaveLength(id === 'node.update' ? 7 : 1)
    if (id === 'node.update') {
      // Agent, terminal, document and folder updates rename or move only; they never accept
      // kind data.
      const titleOnly = shapes.filter(shape => !('data' in (shape.properties ?? {})))
      expect(titleOnly.map(shape => shape.properties?.kind?.const).sort()).toEqual([
        'agent',
        'document',
        'folder',
        'terminal',
      ])
    }
    const primary = shapes.find(shape => 'data' in (shape.properties ?? {})) ?? shapes[0]
    expect(Object.keys(primary.properties ?? {}).sort()).toEqual([...properties].sort())
    expect([...(primary.required ?? [])].sort()).toEqual([...required].sort())
  })
}
it('documents nested focus locators and update frame fields', () => {
  const target = objectShapes(exported('canvas.focus'))[0].properties!.target
  const targets = objectShapes(target)
  expect(targets.map(shape => shape.required)).toEqual([
    ['kind', 'nodeId'],
    ['kind', 'locator'],
  ])
  const locators = objectShapes(targets[1].properties!.locator)
  expect(locators.map(shape => shape.required)).toEqual([
    ['kind', 'spaceId'],
    ['kind', 'name'],
    ['kind', 'worker', 'branch'],
    ['kind', 'worker', 'path'],
  ])
  const frame = objectShapes(objectShapes(exported('node.update'))[0].properties!.frame)[0]
  expect(Object.keys(frame.properties!)).toEqual(['x', 'y', 'width', 'height'])
  expect(frame.required ?? []).toEqual([])
  expect(objectShapes(exported('node.get'))[0].properties!.nodeId.type).toBe('string')
  const force = objectShapes(exported('worktree.archive'))[0].properties!.force
  expect(force.type).toEqual(['boolean', 'null'])
})
