// @vitest-environment node
import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import type { ControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { registerControlSurfaceHandlers } from '../../../src/app/main/controlSurface/registerControlSurfaceHandlers'
import { registerManagedRuntimeHandlers } from '../../../src/app/main/controlSurface/handlers/managedRuntimeHandlers'
import { registerPluginDistributionHandlers } from '../../../src/app/main/controlSurface/handlers/pluginDistributionHandlers'
import { registerWorkerShutdownHandlers } from '../../../src/app/main/controlSurface/handlers/workerShutdownHandlers'
import { registerWorkerConfigurationHandlers } from '../../../src/app/worker/workerConfigurationHandlers'
import {
  CONTROL_SURFACE_OPERATIONS,
  getControlSurfaceOperation,
} from '../../../src/shared/contracts/controlSurface/operations'
import { toAppErrorDescriptor } from '../../../src/shared/errors/appError'
import {
  mutations,
  operationPayloads,
  rootPayloads,
  withoutCases,
} from './operationInputContract.cases'

/*
 * What each operation accepts, the value its handler receives, and the error code of a refusal.
 * CLI, browser, plugin and API callers rely on all three, so a changed line is a changed contract:
 * regenerate (`vitest -u`) only for a deliberate one. Wording is not recorded.
 *
 * A payload that is an array with named properties is left out: JSON cannot carry one.
 */

type Handler = Parameters<ControlSurface['register']>[1]
const handlers: Record<string, Handler> = {}
const surface = {
  register(id, handler) {
    handlers[id] = handler as Handler
  },
} as ControlSurface
type Args<Register extends (...args: never[]) => unknown> = Parameters<Register>[1]
registerControlSurfaceHandlers(surface, {
  ptyRuntime: {},
  plugins: { configureHost() {} },
  ptyStreamHub: { agentRuns: { registry: { onDispose() {} } } },
} as Args<typeof registerControlSurfaceHandlers>)
registerPluginDistributionHandlers(surface, {} as Args<typeof registerPluginDistributionHandlers>)
registerWorkerConfigurationHandlers(surface, {} as Args<typeof registerWorkerConfigurationHandlers>)
registerManagedRuntimeHandlers(surface, { instanceId: 'instance-1' } as Args<
  typeof registerManagedRuntimeHandlers
>)
registerWorkerShutdownHandlers(surface, { requestShutdown() {} })

/** JSON that also tells undefined, NaN and Infinity apart, in key order, cut short but not lossy. */
function text(value: unknown): string {
  const full = render(value)
  return full.length <= 160
    ? full
    : `${full.slice(0, 40)}… ${full.length} chars, sha256 ${createHash('sha256').update(full).digest('hex').slice(0, 12)}`
}

function render(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(render).join(',')}]`
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))
    return `{${entries.map(([key, item]) => `${key}:${render(item)}`).join(',')}}`
  }
  return typeof value === 'string' ? JSON.stringify(value) : String(value)
}

type Outcome = { value: unknown } | { code: string }

function attempt(handler: Handler, payload: unknown): Outcome {
  try {
    return { value: handler.validate(payload) }
  } catch (error) {
    return { code: toAppErrorDescriptor(error, handler.defaultErrorCode).code }
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** The accepted value as its difference from the unchanged payload's, or in full. */
function describeOutcome(outcome: Outcome, unchanged: Outcome): string {
  if ('code' in outcome) {
    return `refused: ${outcome.code}`
  }
  if (!('value' in unchanged) || !isPlainObject(unchanged.value) || !isPlainObject(outcome.value)) {
    return text(outcome.value)
  }
  const before = unchanged.value
  const after = outcome.value
  const changed = [
    ...Object.keys(before)
      .filter(key => !Object.hasOwn(after, key))
      .map(key => `no ${key}`),
    ...Object.keys(after)
      .filter(key => !Object.hasOwn(before, key) || render(before[key]) !== render(after[key]))
      .map(key => `${key}: ${text(after[key])}`),
  ]
  return changed.length ? changed.join('; ') : 'same'
}

function describeOperation(id: string): string {
  const handler = handlers[id]
  const lines: string[] = [id]
  for (const [index, { payload, only, also }] of operationPayloads[id].entries()) {
    const unchanged = attempt(handler, payload)
    if (!('value' in unchanged)) {
      throw new Error(`${id} refuses its own payload ${index}: ${unchanged.code}`)
    }
    lines.push(`  ${render(payload)}`, `  = ${render(unchanged.value)}`)
    /** Field, then outcome, then the changes that lead to it. */
    const fields = new Map<string, Map<string, string[]>>()
    const record = (at: string, change: string, changed: unknown, whole = false) => {
      const outcomes = fields.get(at) ?? new Map<string, string[]>()
      const outcome = attempt(handler, changed)
      const description =
        whole && 'value' in outcome ? text(outcome.value) : describeOutcome(outcome, unchanged)
      outcomes.set(description, [...(outcomes.get(description) ?? []), change])
      fields.set(at, outcomes)
    }
    if (index === 0) {
      for (const { change, payload: changed } of rootPayloads) {
        record('(payload)', change, changed, true)
      }
    }
    for (const { at, change, payload: changed } of mutations(payload, only)) {
      record(at || '(root)', change, changed)
    }
    for (const [change, changed] of Object.entries(also ?? {})) {
      record('(also)', change, changed, true)
    }
    for (const [at, outcomes] of fields) {
      for (const [outcome, changes] of outcomes) {
        lines.push(`    ${at} | ${changes.join(' | ')} -> ${outcome}`)
      }
    }
  }
  return lines.join('\n')
}

const domains = Map.groupBy(Object.keys(operationPayloads), id => id.slice(0, id.indexOf('.')))
it.each([...domains])('keeps what %s operations accept and refuse', async (domain, ids) => {
  await expect(`${ids.map(describeOperation).join('\n\n')}\n`).toMatchFileSnapshot(
    `./__snapshots__/operationInputs/${domain}.txt`,
  )
})

/** The refusals of a request that differs in one field, whose issues do not point at that field. */
function unnamedRefusals(id: string): string[] {
  const operation = getControlSurfaceOperation(id)
  if (operation?.contract !== 'schema') {
    return []
  }
  return operationPayloads[id].flatMap(({ payload, only }) =>
    [...mutations(payload, only)].flatMap(({ at, change, payload: changed }) => {
      if (operation.input.safeParse(changed).success) {
        return []
      }
      const added = { 'extra field': 'extraField', 'own __proto__': '__proto__' }[change]
      const field = [at, added].filter(Boolean).join('.')
      let issues: { path: PropertyKey[] }[] = []
      try {
        handlers[id].validate(changed)
      } catch (error) {
        issues = (toAppErrorDescriptor(error).details?.issues ?? []) as typeof issues
      }
      const named = issues.some(({ path }) => `${path.join('.')}.`.startsWith(`${field}.`))
      return named ? [] : [`${id} ${field}`]
    }),
  )
}

it.each([...domains])('names the field in what %s operations refuse', (_domain, ids) => {
  expect([...new Set(ids.flatMap(unnamedRefusals))]).toEqual([])
})

/** The refusals that leave open whether the input or the operation is at fault. */
function unclearRefusals(id: string): string[] {
  const payloads = operationPayloads[id].flatMap(({ payload, only, also }) => [
    ...rootPayloads.map(({ payload: changed }) => changed),
    ...[...mutations(payload, only)].map(({ payload: changed }) => changed),
    ...Object.values(also ?? {}),
  ])
  return payloads.flatMap(payload => {
    try {
      handlers[id].validate(payload)
      return []
    } catch (error) {
      const refusal = toAppErrorDescriptor(error, handlers[id].defaultErrorCode)
      const issues = (refusal.details as { issues?: unknown[] } | undefined)?.issues
      const clear = refusal.code === 'common.invalid_input' || !!issues?.length
      return clear && !refusal.debugMessage?.startsWith('Error: ')
        ? []
        : [`${id} ${refusal.code}: ${refusal.debugMessage}`]
    }
  })
}

it.each([...domains])(
  'says that the input is at fault when %s operations refuse',
  (_domain, ids) => {
    expect([...new Set(ids.flatMap(unclearRefusals))]).toEqual([])
  },
)

it('has a case for every operation outside the list of older ones', () => {
  const missing = CONTROL_SURFACE_OPERATIONS.map(({ id }) => id).filter(
    id => !Object.hasOwn(operationPayloads, id),
  )
  expect(missing.sort()).toEqual(withoutCases)
})
