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
type GatedFields = Partial<Record<OperationId, Record<string, Gate>>>
type GatedValues = Partial<Record<OperationId, Record<string, Record<string, FeatureFlag>>>>

/**
 * Input fields that an operation of a supported older Worker does not accept. Such a Worker
 * either refuses the request (strict input) or silently drops the field and runs the operation
 * without it (non-strict input: a `dryRun` that really writes). The CLI sends such a field only
 * after the Worker advertises the flag, otherwise it fails with exit 5 and sends nothing.
 *
 * Every input key added to an operation that a supported Worker already has belongs here; the
 * ratchet `tests/unit/app/cliWireInputRatchet.spec.ts` compares the registry against each release
 * that the CLI still works with and names each missing `operation.field`. A new operation needs no
 * row: its command sets `requireOperationDiscovery` instead.
 */
/**
 * Fields added after 0.7.0; one flag for the generation, which no release up to 0.7.0 advertises.
 * A field added after the next release needs the next flag.
 */
const V3: FeatureFlag = 'controlSurfaceInputsV3'
export const GATED_INPUT_FIELDS: GatedFields = {
  'session.stopNode': {
    expectedKinds: V3,
    expectedSpaceIds: V3,
    expectedState: V3,
    expectedTitles: V3,
  },
}

/**
 * Values of a released field that a supported older Worker refuses (e.g. a node kind it predates).
 * Same rule and ratchet as GATED_INPUT_FIELDS, for fixed-value keys such as a discriminated
 * union's tag.
 */
export const GATED_INPUT_VALUES: GatedValues = {}

interface Gates {
  fields: GatedFields
  values: GatedValues
}
const GATES: Gates = { fields: GATED_INPUT_FIELDS, values: GATED_INPUT_VALUES }

/**
 * Whether this Worker reads these fields of the operation. For fields that only tighten a request
 * (a precondition): a Worker that predates them is sent the request without them, and the command
 * keeps the check it makes itself. A Worker is asked only about a field that has a gate.
 *
 * Only a Worker's own answer makes it an older one. A read that got no answer says nothing about
 * the Worker, so the error stands and the write is not sent without its precondition.
 */
export async function workerReadsFields(
  invoke: Invoke,
  id: OperationId,
  fields: object,
): Promise<boolean> {
  const gated = gatedFields(id, fields, GATES)
  if (!gated.length) {
    return true
  }
  const result = (await invoke('system.capabilities', {})) as ControlSurfaceCapabilitiesResult
  return gated.every(({ gate }) => result?.features?.[featureOf(gate)] === true)
}

const featureOf = (gate: Gate) => (typeof gate === 'string' ? gate : gate.feature)
const kebab = (field: string) => field.replace(/[A-Z]/g, c => '-' + c.toLowerCase())

/** The fields of this payload an older Worker would refuse or drop, with the flag each needs. */
function gatedFields(id: string, payload: unknown, gates: Gates): GatedInput[] {
  if (!payload || typeof payload !== 'object') {
    return []
  }
  const input = payload as Record<string, unknown>
  const fields = Object.entries(gates.fields[id as OperationId] ?? {})
    .filter(([field]) => input[field] !== undefined)
    .map(([field, gate]): GatedInput => ({ field, gate }))
  const values = Object.entries(gates.values[id as OperationId] ?? {}).flatMap(
    ([field, flags]): GatedInput[] => {
      const value = input[field]
      return typeof value === 'string' && Object.hasOwn(flags, value)
        ? [{ field, gate: flags[value], value }]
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
export function wireFeatureGate(invoke: Invoke, caller: WireFeatureCaller, gates = GATES) {
  let features: Promise<Features | undefined> | undefined
  return async (id: OperationId, payload: unknown): Promise<void> => {
    const fields = gatedFields(id, payload, gates)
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
