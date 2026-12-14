// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type * as z from 'zod'
import {
  GRANT_WRITE_TARGETS,
  type GrantWriteOperationId,
} from '../../../src/app/main/controlSurface/http/sessionGrantTargets'
import { getControlSurfaceOperation } from '../../../src/shared/contracts/controlSurface/operations'

/**
 * The project-target table names payload fields as free strings. This test ties every row to the
 * operation's input schema: a listed path that does not exist (a renamed field) fails, and so does
 * an id-bearing field that is neither listed nor waived here with a reason (a new field left out).
 */

/** Field names that carry the id of something that belongs to a project. */
const ID_FIELD =
  /^(nodeId|nodeIds|spaceId|projectId|mountId|sessionId|taskNodeId|agentNodeId|viewId)$/

/** Id fields a row deliberately does not check, by operation and path, with the reason. */
const SPAWN = 'runtime creation is admitted only through node.create, which is checked'
const WAIVERS: Partial<Record<GrantWriteOperationId, Record<string, string>>> = {
  'node.create': {
    // nodeCreateWireSchema normalizes `spaceId` into `space: {kind: 'spaceId', spaceId}`.
    spaceId: 'normalized into space.spaceId before the guard reads it, which is listed',
  },
  'plugin.view.close': {
    viewId: 'resolved by the handler to its node or project (assertViewProject)',
  },
  'plugin.view.setTitle': {
    viewId: 'resolved by the handler to its node or project (assertViewProject)',
  },
  'pty.spawnInMount': { mountId: SPAWN },
  'session.launchAgent': { spaceId: SPAWN },
  'session.launchAgentInMount': { mountId: SPAWN },
  'session.spawnTerminal': { spaceId: SPAWN },
}

type Def = { type: string } & Record<string, unknown>
const defOf = (schema: unknown): Def => (schema as { _zod: { def: Def } })._zod.def

/**
 * Every payload path of a schema with the leaf types found there. Arrays are transparent, as in
 * the guard's own reader (`valuesAt`): `nodeIds` is a path whether it holds a string or strings.
 */
function schemaPaths(schema: z.ZodType): Map<string, Set<string>> {
  const paths = new Map<string, Set<string>>()
  const seen = new Set<unknown>()
  const visit = (current: unknown, path: string[]) => {
    const def = defOf(current)
    const key = `${path.join('.')}|${def.type}`
    if (seen.has(current) && seen.has(key)) {
      return
    }
    seen.add(current)
    seen.add(key)
    switch (def.type) {
      case 'object':
        for (const [name, child] of Object.entries(def.shape as Record<string, unknown>)) {
          visit(child, [...path, name])
        }
        return
      case 'union':
        for (const option of def.options as unknown[]) {
          visit(option, path)
        }
        return
      case 'intersection':
        visit(def.left, path)
        visit(def.right, path)
        return
      case 'array':
        visit(def.element, path)
        return
      case 'tuple':
        for (const item of def.items as unknown[]) {
          visit(item, path)
        }
        return
      case 'optional':
      case 'nullable':
      case 'default':
      case 'prefault':
      case 'readonly':
      case 'catch':
      case 'nonoptional':
        visit(def.innerType, path)
        return
      case 'pipe':
        visit(def.in, path)
        return
      case 'lazy':
        visit((def.getter as () => unknown)(), path)
        return
      default: {
        const at = path.join('.')
        if (!paths.has(at)) {
          paths.set(at, new Set())
        }
        paths.get(at)!.add(def.type)
      }
    }
  }
  visit(schema, [])
  return paths
}

const rows = Object.entries(GRANT_WRITE_TARGETS) as [
  GrantWriteOperationId,
  (typeof GRANT_WRITE_TARGETS)[GrantWriteOperationId],
][]

function inputSchema(id: string): z.ZodType {
  const operation = getControlSurfaceOperation(id)
  if (operation?.contract !== 'schema') {
    throw new Error(`${id} has no input schema`)
  }
  return operation.input as z.ZodType
}

function listedPaths(row: (typeof GRANT_WRITE_TARGETS)[GrantWriteOperationId]): string[] {
  return 'none' in row ? [] : Object.values(row).flatMap(paths => [...(paths as string[])])
}

describe('every row of the project-target table matches its operation input', () => {
  it.each(rows)('%s', (id, row) => {
    const paths = schemaPaths(inputSchema(id))
    for (const path of listedPaths(row)) {
      expect(paths.get(path), `${id}: listed path ${path} is not in its input schema`).toBeDefined()
      expect([...paths.get(path)!], `${id}: ${path} holds no string id`).toContain('string')
    }
    const waived = WAIVERS[id] ?? {}
    for (const [path, leafTypes] of paths) {
      const field = path.split('.').at(-1) ?? ''
      if (!ID_FIELD.test(field) || !leafTypes.has('string')) {
        continue
      }
      expect(
        listedPaths(row).includes(path) || Object.hasOwn(waived, path),
        `${id}: id field ${path} is neither in its row nor waived in this test`,
      ).toBe(true)
    }
    for (const [path, reason] of Object.entries(waived)) {
      expect(paths.has(path), `${id}: waived path ${path} is not in its input schema`).toBe(true)
      expect(reason.trim()).not.toBe('')
    }
  })

  it('catches a renamed field and a field left out', () => {
    const paths = schemaPaths(inputSchema('node.create'))
    expect(paths.has('space.projectId')).toBe(true)
    expect(paths.has('space.project')).toBe(false)
    expect([...schemaPaths(inputSchema('note.create')).keys()]).toContain('spaceId')
  })
})
