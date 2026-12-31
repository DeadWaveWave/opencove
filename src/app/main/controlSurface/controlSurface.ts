import { normalizeClientFeatures } from '../../../shared/contracts/controlSurface/clientFeatures'
import { assertGrantSpawnRoute } from './agentSpawnContext'
import { assertGrantTarget } from './grantTargetGuard'
import { sessionGrantRule } from './http/sessionGrantPolicy'
import {
  sessionGrantAllowsOperation,
  sessionGrantDeniedError,
} from './http/sessionGrantAuthorization'
import {
  isAppErrorDescriptor,
  OpenCoveAppError,
  toAppErrorDescriptor,
} from '../../../shared/errors/appError'
import { createUnexpectedErrorLog, type UnexpectedOperationError } from './unexpectedErrorLog'
import type {
  ControlSurfaceInvokeRequest,
  ControlSurfaceInvokeResult,
} from '../../../shared/contracts/controlSurface'
import type { ControlSurfaceContext, ControlSurfaceHandler } from './types'

export interface ControlSurface {
  register: <TPayload, TResult>(
    id: string,
    handler: ControlSurfaceHandler<TPayload, TResult>,
  ) => void
  hasOperation: (id: string) => boolean
  invoke: (
    ctx: ControlSurfaceContext,
    request: ControlSurfaceInvokeRequest,
  ) => Promise<ControlSurfaceInvokeResult<unknown>>
}

function endedWithItsCaller(error: unknown, caller: AbortSignal | undefined): boolean {
  return (
    !!caller?.aborted &&
    (error === caller.reason || (error instanceof Error && error.name === 'AbortError'))
  )
}

export function createControlSurface(
  options: {
    enter?: (id: string) => (() => void) | undefined
    run?: (
      ctx: ControlSurfaceContext,
      request: ControlSurfaceInvokeRequest,
      execute: (context?: ControlSurfaceContext) => Promise<unknown>,
      payload: unknown,
    ) => Promise<unknown>
    /** Where a failure goes that no handler expected; else to stderr alone. */
    onUnexpectedError?: (failure: UnexpectedOperationError) => void
  } = {},
): ControlSurface {
  const handlers = new Map<string, ControlSurfaceHandler<unknown, unknown>>()
  const onUnexpectedError = options.onUnexpectedError ?? createUnexpectedErrorLog()

  const surface: ControlSurface = {
    hasOperation: id => handlers.has(id),
    register: (id, handler) => {
      if (handlers.has(id)) {
        throw new Error(`Control surface handler already registered: ${id}`)
      }

      handlers.set(id, handler as ControlSurfaceHandler<unknown, unknown>)
    },
    invoke: async (ctx, request) => {
      if (
        ctx.requestAuth?.kind === 'session-grant' &&
        !sessionGrantAllowsOperation(request.id, ctx.requestAuth.grant, ctx.requestAuth.control)
      ) {
        return {
          __opencoveControlEnvelope: true,
          ok: false,
          error: sessionGrantDeniedError(
            request.id,
            ctx.requestAuth.grant,
            ctx.requestAuth.control,
          ),
        }
      }
      const handler = handlers.get(request.id)
      if (!handler || handler.kind !== request.kind) {
        return {
          __opencoveControlEnvelope: true,
          ok: false,
          error: toAppErrorDescriptor(
            new Error(`Unknown control surface ${request.kind}: ${request.id}`),
            'common.invalid_input',
          ),
        }
      }

      let leave: (() => void) | undefined
      try {
        ctx = {
          ...ctx,
          clientFeatures: normalizeClientFeatures(request.clientFeatures ?? ctx.clientFeatures),
        }
        leave = options.enter?.(request.id)
        ctx.assertActive?.()
        const payload = handler.validate(request.payload)
        if (ctx.requestAuth?.kind === 'session-grant') {
          const control = ctx.requestAuth.control
          const rule = sessionGrantRule(request.id, control?.level, control?.workerAccess === true)
          if (rule.access === 'constrained') {
            rule.check(payload, {
              grant: ctx.requestAuth.grant,
              wirePayload: request.payload,
              operationId: request.id,
            })
          }
        }
        assertGrantSpawnRoute(surface, ctx, request.id)
        const targetCheck = assertGrantTarget(surface, ctx, request.id, payload)
        if (targetCheck) {
          await targetCheck
        }
        const execute = async (context = ctx) => await handler.handle(context, payload)
        const value = options.run
          ? await options.run(ctx, request, execute, payload)
          : await execute()

        return {
          __opencoveControlEnvelope: true,
          ok: true,
          // As the handler returned it: operations compose each other through invoke, and what
          // a grant may not read is taken out of its response by the transport.
          value,
        }
      } catch (error) {
        // An application error is an answer. Anything else is about to lose its identity to the
        // default code, so its type and system call are recorded here, for every handler (#947).
        // The abort of a caller that left is no failure: nobody waits for the answer.
        if (
          !(error instanceof OpenCoveAppError) &&
          !isAppErrorDescriptor(error) &&
          !endedWithItsCaller(error, ctx.signal)
        ) {
          onUnexpectedError({ operation: request.id, code: handler.defaultErrorCode, error })
        }
        return {
          __opencoveControlEnvelope: true,
          ok: false,
          error: toAppErrorDescriptor(error, handler.defaultErrorCode),
        }
      } finally {
        leave?.()
      }
    },
  }
  return surface
}
