import type { ControlSurfaceCapabilitiesResult } from '../../../shared/contracts/dto'
import type { CommandArgs, OperationId, OptionSpec } from './command'
import { CliError } from './errors'
import type { Invoke } from './identity'

type Features = ControlSurfaceCapabilitiesResult['features']
/** A boolean `system.capabilities.features` flag a Worker advertises. */
export type FeatureFlag = {
  [K in keyof Features]-?: NonNullable<Features[K]> extends boolean ? K : never
}[keyof Features]

/** The flag, or the flag and the CLI option that sends the field when it is not `--<kebab-field>`. */
/** `option`: the option that sends the field; `words`: what the caller did, when no one option did. */
type Gate = FeatureFlag | { feature: FeatureFlag; option: string; words?: string }

/**
 * Input fields a released Worker's operation does not accept. A Worker that predates a field
 * either refuses the request (strict input) or silently drops the field and runs the operation
 * without it (non-strict input: a `dryRun` that really writes). The CLI sends such a field only
 * after the Worker advertises the flag, otherwise it fails with exit 5 and sends nothing.
 *
 * Every input key added to an operation that a released Worker already has belongs here; the
 * ratchet `tests/unit/app/cliWireInputRatchet.spec.ts` compares the registry against the released
 * baseline and names each missing `operation.field`. A new operation needs no row: its command
 * sets `requireOperationDiscovery` instead.
 */
/** Fields added after the last release (origin/main eeba8a4); one flag for the generation. */
const V2: FeatureFlag = 'controlSurfaceInputsV2'
export const GATED_INPUT_FIELDS: Partial<Record<OperationId, Record<string, Gate>>> = {
  'node.create': {
    allowOverlap: V2,
    attemptId: { feature: V2, option: '--node', words: 'a restart' },
    replaces: { feature: V2, option: '--node', words: 'a restart' },
  },
  'node.delete': {
    dryRun: V2,
    expectedKinds: { feature: V2, option: '--kind' },
    expectedSpaceIds: { feature: V2, option: '--space', words: 'a filter in one Space' },
    expectedState: { feature: V2, option: '--state' },
    expectedTitles: { feature: V2, option: '--title' },
    includingSelf: V2,
    nodeIds: { feature: V2, option: '--node', words: 'several --node or a filter' },
  },
  'node.update': {
    allowOverlap: V2,
    dryRun: V2,
    expectedKinds: { feature: V2, option: '--kind' },
    expectedSpaceIds: { feature: V2, option: '--space', words: 'a filter in one Space' },
    expectedState: { feature: V2, option: '--state' },
    expectedTitles: { feature: V2, option: '--title' },
    labelColorOverride: { feature: V2, option: '--color' },
  },
  'session.kill': { includingSelf: V2 },
  'session.stopNode': {
    dryRun: V2,
    expectedKinds: { feature: V2, option: '--kind' },
    expectedSpaceIds: { feature: V2, option: '--space', words: 'a filter in one Space' },
    expectedState: { feature: V2, option: '--state' },
    expectedTitles: { feature: V2, option: '--title' },
    includingSelf: V2,
  },
  'space.create': {
    allowOverlap: V2,
    dryRun: V2,
    nodeIds: { feature: V2, option: '--move' },
    near: V2,
  },
  'space.createChild': { dryRun: V2 },
  'space.update': {
    allowOverlap: V2,
    dryRun: V2,
    grow: V2,
    labelColor: { feature: V2, option: '--color' },
  },
  'worktree.create': {
    base: V2,
    branch: V2,
    keepSpaceName: { feature: V2, option: '--keep-name' },
  },
}

/**
 * Values of a released field that a released Worker refuses (e.g. a node kind it predates). Same
 * rule and ratchet as GATED_INPUT_FIELDS, for fixed-value keys such as a discriminated union's tag.
 */
export const GATED_INPUT_VALUES: Partial<
  Record<OperationId, Record<string, Record<string, FeatureFlag>>>
> = {
  'node.create': { kind: { document: V2, folder: V2 } },
  'node.update': { kind: { document: V2, folder: V2 } },
}

/** What a Worker from before the capabilities read answers it with. */
export const NO_CAPABILITIES_READ = 'Unknown control surface query: system.capabilities'

/**
 * Whether this Worker advertises the fields added after the last release. For a field that only
 * tightens a request (a precondition): a Worker that predates it is sent the request without it,
 * and the command keeps the check it makes itself. One capabilities read per run.
 *
 * Only a Worker's own answer makes it an older one: it lists no such flag, or it has no
 * capabilities read at all. A read that got no answer says nothing about the Worker, so the error
 * stands and the write is not sent without its precondition.
 */
export async function workerTakesNewInputs(invoke: Invoke): Promise<boolean> {
  try {
    const result = (await invoke('system.capabilities', {})) as ControlSurfaceCapabilitiesResult
    return result?.features?.[V2] === true
  } catch (error) {
    if (error instanceof CliError && error.debugMessage === NO_CAPABILITIES_READ) {
      return false
    }
    throw error
  }
}

const featureOf = (gate: Gate) => (typeof gate === 'string' ? gate : gate.feature)
const kebab = (field: string) => field.replace(/[A-Z]/g, c => '-' + c.toLowerCase())

/** The fields of this payload an older Worker would refuse or drop, with the flag each needs. */
function gatedFields(id: string, payload: unknown): GatedInput[] {
  if (!payload || typeof payload !== 'object') {
    return []
  }
  const input = payload as Record<string, unknown>
  const fields = Object.entries(GATED_INPUT_FIELDS[id as OperationId] ?? {})
    .filter(([field]) => input[field] !== undefined)
    .map(([field, gate]): GatedInput => ({ field, gate }))
  const values = Object.entries(GATED_INPUT_VALUES[id as OperationId] ?? {}).flatMap(
    ([field, gates]): GatedInput[] => {
      const value = input[field]
      return typeof value === 'string' && Object.hasOwn(gates, value)
        ? [{ field, gate: gates[value], value }]
        : []
    },
  )
  return [...fields, ...values]
}

/** A field this payload sends that needs a flag; `value` when only that value is gated. */
interface GatedInput {
  field: string
  gate: Gate
  value?: string
}

export interface WireFeatureCaller {
  /** The running command's words, e.g. `space create`; absent for `api call`. */
  commandPath?: string
  options?: Record<string, OptionSpec>
  args?: CommandArgs
}

/** Fails with exit 5 before a request whose fields this Worker predates; one capabilities read. */
export function wireFeatureGate(invoke: Invoke, caller: WireFeatureCaller) {
  let features: Promise<Features | undefined> | undefined
  return async (id: OperationId, payload: unknown): Promise<void> => {
    const fields = gatedFields(id, payload)
    if (!fields.length) {
      return
    }
    features ??= (
      invoke('system.capabilities', {}) as Promise<ControlSurfaceCapabilitiesResult>
    ).then(result => result?.features)
    const advertised = await features
    const missing = fields.find(({ gate }) => advertised?.[featureOf(gate)] !== true)
    if (missing) {
      throw olderWorker(id, missing, caller)
    }
  }
}

function olderWorker(id: string, input: GatedInput, caller: WireFeatureCaller): CliError {
  const { field, gate, value } = input
  const option = value === undefined ? callerOption(field, gate, caller) : undefined
  const words = typeof gate === 'string' ? undefined : gate.words
  const what =
    value !== undefined
      ? field === 'kind'
        ? `${value} nodes`
        : `${field} "${value}" in ${id}`
      : !caller.commandPath
        ? `the ${field} input of ${id}`
        : words
          ? `${words} on ${caller.commandPath}`
          : option
            ? `${option} on ${caller.commandPath}`
            : `the ${field} input of ${id} that ${caller.commandPath} sends`
  return new CliError(
    'cli.unsupported',
    5,
    `This Worker is older than this CLI and does not support ${what}. Nothing was changed.`,
    'Restart OpenCove so it runs the Worker that matches this CLI, or update the remote Worker, then retry.',
    { operation: id, field, ...(value !== undefined ? { value } : {}), feature: featureOf(gate) },
  )
}

/** The option the caller typed that produced the field, when the running command declares it. */
function callerOption(field: string, gate: Gate, caller: WireFeatureCaller): string | undefined {
  const declared = caller.options ?? {}
  const named = typeof gate === 'string' ? undefined : gate.option.replace(/^--/, '')
  const key = [named, kebab(field)].find(
    name =>
      name !== undefined &&
      name in declared &&
      (caller.args?.explicitOptions?.has(name) ?? caller.args?.options[name] !== undefined),
  )
  return key ? `--${key}` : undefined
}
