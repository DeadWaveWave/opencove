import { shellWord } from './shellWord'
import { setTimeout as delay } from 'node:timers/promises'
import {
  agentRunEventSchema,
  agentRunSnapshotSchema,
} from '../../../shared/contracts/dto/agentRunStateSchema'
import type { AgentRunEvent } from '../../../shared/contracts/dto/agentRunState'
import type { Connection } from './context'
import { agentEvents } from './agentEvents'
import { CliError } from './errors'
import type { TurnWaitResult } from './agentWaitTurn'
import { AgentWaitProjection, type WaitSnapshot } from './agentWaitProjection'
import { presentAgentTurnError } from './agentTurnError'
import { AgentWaitEvidence, agentWaitWatermarkSchema } from './agentWaitEvidence'
import * as z from 'zod'
import { AgentWaitPolicy } from './agentWaitPolicy'
import { durationText } from './waitBudget'

export type WaitUntil = 'idle' | 'waiting' | 'exited' | 'turn-end'
export interface WaitOptions {
  nodeIds: string[]
  until?: WaitUntil
  turnId?: string
  any: boolean
  throughWaiting?: boolean
  timeoutMs: number
  /** The whole budget a timeout reports, when `timeoutMs` is what is left of it. */
  budgetMs?: number
  connection: Connection
  fetch: typeof fetch
  signal?: AbortSignal
  query(
    id: 'agent.get' | 'agent.list' | 'agent.finalMessage',
    payload: unknown,
    signal: AbortSignal,
  ): Promise<unknown>
}

type StateWaitResult = {
  until: WaitUntil | undefined
  mode: string
  agents: (WaitSnapshot | { nodeId: string; state: 'unknown' })[]
}
export function waitForAgents(options: WaitOptions & { turnId: string }): Promise<TurnWaitResult>
export function waitForAgents(
  options: WaitOptions & { turnId?: undefined },
): Promise<StateWaitResult>
export function waitForAgents(options: WaitOptions): Promise<StateWaitResult | TurnWaitResult>
/** Worker decisions are authoritative. Local state is only a cursor-fenced projection. */
export async function waitForAgents(
  options: WaitOptions,
): Promise<StateWaitResult | TurnWaitResult> {
  const controller = new AbortController()
  const interrupt = () => controller.abort()
  options.signal?.addEventListener('abort', interrupt, { once: true })
  if (options.signal?.aborted) {
    interrupt()
  }
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, options.timeoutMs)
  const nodeIds = [...new Set(options.nodeIds)]
  const result = () => ({
    until: options.until,
    mode: options.any ? 'any' : 'all',
    agents: nodeIds.map(nodeId => ({
      ...(projection.snapshot(nodeId) ?? {
        nodeId,
        state: 'unknown' as const,
      }),
      ...policy.completion(nodeId),
    })),
  })
  let evidence: AgentWaitEvidence | undefined
  const conflicts = new Map<string, Set<string>>()
  let projection = new AgentWaitProjection(nodeIds, options.turnId, conflicts)
  const success = async () => {
    await evidence?.enrichIdentifiers()
    const ended = evidence?.result
    const current = projection.snapshot(nodeIds[0])
    return ended
      ? { ...ended, state: current?.sessionId === ended.sessionId ? current.state : ended.state }
      : result()
  }
  const policy = new AgentWaitPolicy({ ...options, nodeIds })
  const satisfied = (retain = true) => policy.satisfied(projection, !!evidence?.result, retain)
  const query = async (id: 'agent.get' | 'agent.list' | 'agent.finalMessage', payload: unknown) => {
    controller.signal.throwIfAborted()
    return options.query(id, payload, controller.signal)
  }
  const watermark = async () => agentWaitWatermarkSchema.parse(await query('agent.list', {}))
  const get = (nodeId: string) => query('agent.get', { nodeId })
  try {
    while (!controller.signal.aborted) {
      const baseline = z
        .object({
          ...agentWaitWatermarkSchema.shape,
          agents: z.array(agentRunSnapshotSchema),
          turnArchive: z.boolean().optional(),
        })
        .parse(await query('agent.list', {}))
      let cursor = { epoch: baseline.epoch, seq: baseline.seq }
      projection = new AgentWaitProjection(
        nodeIds,
        options.turnId,
        conflicts,
        (nodeId, sessionId) => policy.bind(nodeId, sessionId),
      )
      evidence =
        options.turnId === undefined
          ? undefined
          : new AgentWaitEvidence(options.turnId, query, baseline.turnArchive === true)
      // Only the Worker's binding-aware get resolves owners, including exited sessions.
      await projection.initialize(get)
      projection.reconciliation.defer(await watermark())
      const evaluate = async (
        event?: AgentRunEvent,
        allowAttention = false,
      ): Promise<'done' | 'pending' | 'resync'> => {
        if (event) {
          policy.retainCompletion(event)
        }
        const selected = projection.snapshot(nodeIds[0])
        // Retain monotonic identity evidence during replay; success still needs a coherent cursor.
        if (selected) {
          evidence?.retain(selected, event)
        }
        const status = projection.reconciliation.status(cursor)
        if (status !== 'ready') {
          return status
        }
        await evidence?.observe(selected, event, nodeIds[0])
        controller.signal.throwIfAborted()
        const evidenceStatus = evidence?.reconcile(cursor) ?? 'ready'
        if (evidenceStatus !== 'ready') {
          return evidenceStatus
        }
        policy.promoteCompletions()
        if (satisfied(allowAttention)) {
          return 'done'
        }
        if (allowAttention) {
          policy.attention(projection)
          projection.assertTargetsPresent()
        }
        return 'pending'
      }
      const initial = await evaluate()
      if (initial === 'done') {
        // Complete optional IO before finally aborts/cleans up this wait.
        return await success()
      }
      if (initial === 'resync') {
        continue
      }
      // One global ordered stream reconciles all selected owners to a common cursor.
      const subscription = new AbortController()
      const stop = () => subscription.abort()
      controller.signal.addEventListener('abort', stop, { once: true })
      if (controller.signal.aborted) {
        stop()
      }
      let resync = false
      const watch = async () => {
        while (!subscription.signal.aborted) {
          try {
            for await (const raw of agentEvents({
              ...options,
              onOpen: async () => {
                // Capture after every successful (re)subscription, before consuming replay.
                projection.reconciliation.defer(await watermark())
                const status = await evaluate(undefined, true)
                if (status === 'resync') {
                  resync = true
                }
                if (status !== 'pending') {
                  stop()
                }
              },
              nodeId: undefined,
              epoch: cursor.epoch,
              afterSeq: cursor.seq,
              signal: subscription.signal,
            })) {
              if (subscription.signal.aborted) {
                return
              }
              if (
                raw &&
                typeof raw === 'object' &&
                'type' in raw &&
                raw.type === 'resync_required'
              ) {
                resync = true
                stop()
                return
              }
              const event = agentRunEventSchema.parse(raw)
              if (event.epoch !== cursor.epoch) {
                resync = true
                stop()
                return
              }
              if (event.seq <= cursor.seq) {
                continue
              }
              cursor = { epoch: event.epoch, seq: event.seq }
              const resolutions = projection.resolutions(event)
              if (resolutions.length) {
                const owner = projection.owner(nodeIds[0])
                for (const nodeId of resolutions) {
                  await projection.resolve(nodeId, get)
                }
                projection.reconciliation.defer(await watermark())
                if (options.turnId !== undefined && owner !== projection.owner(nodeIds[0])) {
                  evidence = new AgentWaitEvidence(
                    options.turnId,
                    query,
                    baseline.turnArchive === true,
                  )
                }
              }
              const applied = projection.apply(event)
              const status = await evaluate(applied ? event : undefined, true)
              if (status === 'resync') {
                resync = true
                stop()
                return
              }
              if (status === 'done') {
                stop()
                return
              }
            }
          } catch (error) {
            if (subscription.signal.aborted) {
              return
            }
            if (error instanceof CliError || error instanceof z.ZodError) {
              throw error
            }
          }
          if (!subscription.signal.aborted) {
            await delay(100, undefined, { signal: subscription.signal }).catch(() => {})
          }
        }
      }
      try {
        await watch()
      } finally {
        stop()
        controller.signal.removeEventListener('abort', stop)
      }
      controller.signal.throwIfAborted()
      if (!resync && satisfied()) {
        // Complete optional IO before finally aborts/cleans up this wait.
        return await success()
      }
    }
    controller.signal.throwIfAborted()
    throw new Error('Unreachable wait state')
  } catch (error) {
    if (controller.signal.aborted) {
      throw new CliError(
        timedOut ? 'agent.wait_timeout' : 'cli.interrupted',
        timedOut ? 124 : 130,
        timedOut
          ? `Timed out after ${durationText(options.budgetMs ?? options.timeoutMs)} waiting for agents.`
          : 'Agent wait interrupted.',
        'Inspect the agents; waiting never sends input.',
        { ...(timedOut ? { reason: 'wait_timeout' } : {}), lastKnown: result() },
        undefined,
        nodeIds.slice(0, 3).map(nodeId => `opencove agent get --node ${shellWord(nodeId)}`),
      )
    }
    if (error instanceof z.ZodError) {
      throw new CliError(
        'agent.stream_invalid',
        5,
        'Invalid agent snapshot or event.',
        'Use matching CLI/Worker versions and inspect agent get.',
      )
    }
    if (error instanceof CliError) {
      throw presentAgentTurnError(error, {
        nodeId: nodeIds[0],
        sessionId: projection.snapshot(nodeIds[0])?.sessionId,
        turnId: options.turnId,
      })
    }
    throw error
  } finally {
    clearTimeout(timer)
    controller.abort()
    options.signal?.removeEventListener('abort', interrupt)
  }
}
