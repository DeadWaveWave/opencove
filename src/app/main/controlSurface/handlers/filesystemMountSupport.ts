import { fileURLToPath } from 'node:url'
import type { ApprovedWorkspaceStore } from '../../../../contexts/workspace/infrastructure/approval/ApprovedWorkspaceStore'
import { createAppError, OpenCoveAppError } from '../../../../shared/errors/appError'
import type { ResolveMountTargetResult } from '../../../../shared/contracts/dto'
import type { WorkerTopologyStore } from '../topology/topologyStore'
import {
  outsideMountError,
  resolveMountUri,
  type Fenced,
  type MountUri,
} from '../topology/fileUriScope'
import type { ControlSurfaceContext } from '../types'
import {
  ControlSurfaceTimeoutError,
  invokeControlSurface,
} from '../remote/controlSurfaceHttpClient'

type RemoteEndpointConnection = {
  hostname: string
  port: number
  token: string
}

export {
  isRecord,
  normalizeMountId,
  normalizeFileSystemUri,
} from '../../../../shared/contracts/controlSurface/operations/filesystemMountPayloadSupport'

export function createApprovedUriAsserter(
  approvedWorkspaces: ApprovedWorkspaceStore,
): (uri: string, debugMessage: string) => Promise<void> {
  return async (uri, debugMessage) => {
    const path = fileURLToPath(uri)
    const isApproved = await approvedWorkspaces.isPathApproved(path)
    if (!isApproved) {
      throw createAppError('common.approved_path_required', { debugMessage })
    }
  }
}

export async function resolveMountTargetOrThrow(options: {
  topology: WorkerTopologyStore
  mountId: string
}): Promise<ResolveMountTargetResult> {
  const target = await options.topology.resolveMountTarget({ mountId: options.mountId })
  if (!target) {
    throw createAppError('common.invalid_input', {
      debugMessage: `Unknown mountId: ${options.mountId}`,
    })
  }

  return target
}

/** The fence for one URI of a request; throws `outside_mount` when the mount does not hold it. */
export async function fenceMountUriOrThrow(options: {
  topology: WorkerTopologyStore
  target: ResolveMountTargetResult
  uri: string
  label: string
}): Promise<MountUri> {
  const uri = await resolveMountUri(options)
  if (uri === null) {
    throw outsideMountError(`${options.label} is outside mount root`)
  }
  return uri
}

/** How the fence's messages name a field; any other field is named as it is. */
const URI_FIELD_LABELS: Record<string, string> = { sourceUri: 'source', targetUri: 'target' }

/**
 * The handler of an operation that takes a mount and URIs. Its body never sees the caller's strings:
 * it gets the mount and the input with every URI answered by the fence, so what is checked, what
 * runs here and what goes to another Worker is one value (#995).
 */
export function fencedMountHandler<Input extends { mountId: string }, Result>(
  deps: {
    topology: WorkerTopologyStore
    /** Set when a local mount refuses an unapproved path before a path outside the mount. */
    assertApprovedUri?: (uri: string, debugMessage: string) => Promise<void>
  },
  operationId: string,
  run: (
    ctx: ControlSurfaceContext,
    request: { target: ResolveMountTargetResult; input: Fenced<Input> },
  ) => Promise<Result>,
): (ctx: ControlSurfaceContext, payload: Input) => Promise<Result> {
  return async (ctx, payload) => {
    const target = await resolveMountTargetOrThrow({
      topology: deps.topology,
      mountId: payload.mountId,
    })
    const fields = Object.entries(payload).filter(
      (entry): entry is [string, string] => /^uri$|Uri$/.test(entry[0]) && entry[1] !== undefined,
    )
    const fenced: Array<{ key: string; label: string; raw: string; uri: MountUri | null }> = []
    for (const [key, raw] of fields) {
      fenced.push({
        key,
        label: `${operationId} ${URI_FIELD_LABELS[key] ?? key}`,
        raw,
        // Two fields of one request share one lookup: the first answer is remembered.
        // eslint-disable-next-line no-await-in-loop
        uri: await resolveMountUri({ topology: deps.topology, target, uri: raw }),
      })
    }
    if (deps.assertApprovedUri && target.endpointId === 'local') {
      for (const { label, raw, uri } of fenced) {
        // eslint-disable-next-line no-await-in-loop
        await deps.assertApprovedUri(uri ?? raw, `${label} is outside approved roots`)
      }
    }
    const input = { ...payload } as Record<string, unknown>
    for (const { key, label, uri } of fenced) {
      if (uri === null) {
        throw outsideMountError(`${label} is outside mount root`)
      }
      input[key] = uri
    }
    return await run(ctx, { target, input: input as Fenced<Input> })
  }
}

async function resolveRemoteOrThrow(
  topology: WorkerTopologyStore,
  endpointId: string,
): Promise<RemoteEndpointConnection> {
  const endpoint = await topology.resolveRemoteEndpointConnection(endpointId)
  if (!endpoint) {
    throw createAppError('worker.unavailable', {
      debugMessage: `Remote endpoint unavailable: ${endpointId}`,
    })
  }

  return endpoint
}

/** A URI that goes to another Worker comes from the fence. */
type RemotePayload = Record<string, unknown> & {
  uri?: MountUri
  sourceUri?: MountUri
  targetUri?: MountUri
}

export async function invokeRemoteValue<TResult>(options: {
  assertActive?: () => void
  /** Ends a query when its caller has left. */
  signal?: AbortSignal
  /** Called while the content of a file arrives. */
  onData?: () => void
  topology: WorkerTopologyStore
  endpointId: string
  id: string
  kind: 'query' | 'command'
  payload: RemotePayload
}): Promise<TResult> {
  options.assertActive?.()
  const endpoint = await resolveRemoteOrThrow(options.topology, options.endpointId)
  options.assertActive?.()

  try {
    const { result } = await invokeControlSurface(
      endpoint,
      { kind: options.kind, id: options.id, payload: options.payload },
      { signal: options.signal, onData: options.onData },
    )

    if (!result) {
      throw createAppError('worker.unavailable', {
        debugMessage: `Remote control surface unavailable: ${options.endpointId}`,
      })
    }

    if (result.ok === false) {
      throw createAppError(result.error)
    }

    return result.value as TResult
  } catch (error) {
    if (error instanceof OpenCoveAppError) {
      throw error
    }
    if (options.signal?.aborted) {
      options.assertActive?.()
    }
    if (error instanceof ControlSurfaceTimeoutError) {
      throw createAppError('worker.request_timeout', {
        details: options.kind === 'query' ? { reason: 'read_timeout' } : { outcome: 'unknown' },
      })
    }

    throw createAppError('worker.unavailable', {
      debugMessage:
        error instanceof Error
          ? `${error.name}: ${error.message}`
          : `Remote control surface unavailable: ${options.endpointId}`,
    })
  }
}
