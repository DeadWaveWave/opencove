import { clearAgentRunHistory } from './AgentRunHistoryMaintenance'
import { observeRunConversation } from './AgentRunConversationIngress'
import {
  subscribeAgentRuns,
  type RetainedEvent,
  type ContextualPublication,
} from './AgentRunSubscriptions'
import type { AgentTurnArchive, ArchiveMembership } from './AgentTurnArchive'
import { readExactArchivedTurn } from './AgentTurnArchiveRead'
import { finalTurnMessage } from './AgentTurnRecord'
import { createAppError } from '../../../shared/errors/appError'
import { AgentSubmissionEvidence } from './AgentSubmissionEvidence'
import { ClaudeTurnContinuation } from './ClaudeTurnContinuation'
import { commitAgentRunUpdate } from './AgentRunStateUpdate'
import type { ClaudeTranscriptObservation } from '../../../shared/runtime/agentHook/claudeTranscript'
import { AgentTurnHistory, type FinalMessageSelector } from './AgentTurnHistory'
import type { PromptSubmissionEvidence } from '../../../shared/runtime/agentHook/claudePromptEvidence'
import {
  projectRunStateFence,
  disposeRunConversation,
  setRunRuntimeContext,
  runBinding,
  readRunPromptIdentity,
  readRunInputTarget,
  claimRunNodeBinding,
  publishRunTransition,
  readRunFinalMessage,
  acceptsRunObservation,
  listAgentRunSnapshots,
  type AgentRunEntry as Entry,
  type AgentRunBinding as Binding,
} from './AgentRunStateEntry'
import { AgentRunStateFences } from './AgentRunStateFences'
import type { RunStateFence, RunStateReceipt } from './ports/PromptDeliveryPorts'
import {
  createAgentRunModel,
  mirrorAgentRunModel,
  type AgentRunObservation,
  type AgentRunSnapshot,
} from '../domain/agentRunState'
import type { AgentRunEvent as AgentRuntimeEvent } from '../../../shared/contracts/dto/agentRunState'
export type { AgentRunEvent as AgentRuntimeEvent } from '../../../shared/contracts/dto/agentRunState'
import type { AgentRuntimeFilter, AgentRuntimeResync } from './AgentRunSubscriptionTypes'
export type { AgentRuntimeFilter, AgentRuntimeResync } from './AgentRunSubscriptionTypes'

/** Worker lifetime owner. Uses an injected scheduler; no persistence, transport or renderer dependencies. */
export class AgentRunStateRegistry {
  private readonly disposeListeners = new Set<() => void>()
  onDispose(listener: () => void): void {
    this.disposeListeners.add(listener)
  }
  private readonly submissionEvidence = new AgentSubmissionEvidence()
  private readonly fences = new AgentRunStateFences()
  private tokenSequence = 0
  private readonly entries = new Map<string, Entry>()
  private readonly nodeBindings = new Map<string, Entry>()
  private readonly events: RetainedEvent[] = []
  private readonly subscribers = new Set<(event: RetainedEvent) => void>()
  private readonly deliveryQueue: RetainedEvent[] = []
  private delivering = false
  private sequence = 0
  private readonly retention: number

  constructor(
    private readonly ports: {
      epoch: string
      now: () => number
      createTurnId: () => string
      /** Asynchronous callback; returns cancellation. Owned by the Worker, not a listener. */
      schedule: (callback: () => void, delayMs: number) => () => void
      retention?: number
      archive?: AgentTurnArchive
      membership?: ArchiveMembership
      isRemote?: (locator: { nodeId: string } | { sessionId: string }) => boolean
      onSubscriberError?: (error: unknown) => void
    },
  ) {
    this.retention = ports.retention ?? 1024
    if (!Number.isSafeInteger(this.retention) || this.retention < 1) {
      throw new Error('Agent event retention must be a positive integer')
    }
  }
  register(
    input: Omit<Parameters<typeof createAgentRunModel>[0], 'now'> & {
      projectId?: string
      launchNodeId?: string
      spaceId?: string
    },
  ): void {
    const existing = this.entries.get(input.sessionId)
    if (
      existing?.model.incarnation === input.incarnation &&
      existing.model.snapshot.provider === input.provider
    ) {
      return
    }
    existing?.cancelExpiry?.()
    disposeRunConversation(existing)
    if (existing) {
      this.releaseNodeBinding(existing)
    }
    const entry: Entry = {
      launchNodeId: input.launchNodeId ?? input.nodeId ?? null,
      history: new AgentTurnHistory({
        archive: this.ports.archive,
        membership: this.ports.membership,
        now: this.ports.now,
        providerScopedPrompts: () => entry.conversation !== undefined,
        nodeId: () => entry.launchNodeId ?? entry.model.snapshot.nodeId,
        remote: () => entry.remote,
      }),
      conversationSchedule: this.ports.schedule,
      continuation: new ClaudeTurnContinuation(),
      token: `${input.incarnation}:${++this.tokenSequence}`,
      bindingGeneration: 0,
      cursor: this.fences.nextCursor(),
      remote: false,
      model: createAgentRunModel({ ...input, now: this.ports.now() }),
      projectId: input.projectId,
      spaceId: input.spaceId,
    }
    this.entries.set(input.sessionId, entry)
    const notifyDisplaced = this.claimNodeBinding(entry.model.snapshot.nodeId, entry)
    this.publish(
      entry,
      'agent.state_changed',
      undefined,
      false,
      existing ? runBinding(existing) : undefined,
    )
    notifyDisplaced()
    this.notifyFence(entry)
    this.flushDelivery()
  }
  bind(
    sessionId: string,
    binding: { nodeId: string | null; projectId?: string; spaceId?: string },
  ): void {
    const entry = this.entries.get(sessionId)
    if (!entry) {
      return
    }
    if (
      entry.model.snapshot.nodeId === binding.nodeId &&
      entry.projectId === binding.projectId &&
      entry.spaceId === binding.spaceId
    ) {
      return
    }
    entry.bindingGeneration++
    const previousBinding = runBinding(entry)
    this.releaseNodeBinding(entry)
    entry.model.snapshot = { ...entry.model.snapshot, nodeId: binding.nodeId }
    entry.projectId = binding.projectId
    entry.spaceId = binding.spaceId
    const notifyDisplaced = this.claimNodeBinding(binding.nodeId, entry)
    this.publish(entry, 'agent.state_changed', undefined, false, previousBinding)
    notifyDisplaced()
    this.notifyFence(entry)
    this.flushDelivery()
  }
  mirror(
    sessionId: string,
    snapshot: AgentRunSnapshot,
    endedTurn?: AgentRuntimeEvent['endedTurn'],
  ): void {
    const entry = this.entries.get(sessionId)
    if (!entry) {
      return
    }
    entry.cancelExpiry?.()
    entry.cancelExpiry = undefined
    const next = { ...structuredClone(snapshot), sessionId, nodeId: entry.model.snapshot.nodeId }
    const changed = JSON.stringify(next) !== JSON.stringify(entry.model.snapshot)
    entry.model = mirrorAgentRunModel(entry.model, next)
    publishRunTransition(entry, changed, endedTurn, {
      publish: (...args) => this.publish(...args),
      notify: () => {
        if (changed) {
          this.notifyFence(entry)
        }
      },
      flush: () => this.flushDelivery(),
    })
  }
  observe(
    sessionId: string,
    observation: AgentRunObservation,
    evidence?: PromptSubmissionEvidence,
  ): void {
    const entry = this.entries.get(sessionId)
    if (!entry) {
      return
    }
    if (
      entry.model.incarnation !== observation.incarnation ||
      !this.acceptsObservation(sessionId, observation.source, evidence)
    ) {
      return
    }
    if (observation.source === 'exit') {
      disposeRunConversation(entry)
    }
    this.update(entry, observation, evidence)
  }
  acceptsObservation(
    sessionId: string,
    source: AgentRunObservation['source'],
    evidence?: PromptSubmissionEvidence,
  ): boolean {
    return acceptsRunObservation(this.entries.get(sessionId), source, evidence)
  }
  observeClaudeTranscript(
    sessionId: string,
    incarnation: string,
    record: ClaudeTranscriptObservation,
  ): void {
    const entry = this.entries.get(sessionId)
    if (!entry || entry.model.incarnation !== incarnation) {
      return
    }
    observeRunConversation(entry, record, {
      now: this.ports.now,
      update: () => this.update(entry, null),
      publish: (...args) => this.publish(...args),
      notify: () => this.notifyFence(entry),
      flush: () => this.flushDelivery(),
    })
  }

  private update(
    entry: Entry,
    observation: AgentRunObservation | null,
    evidence?: PromptSubmissionEvidence,
  ): void {
    commitAgentRunUpdate(entry, observation, evidence, {
      now: this.ports.now(),
      createTurnId: this.ports.createTurnId,
      schedule: this.ports.schedule,
      update: () => this.update(entry, null),
      publish: (...args) => this.publish(...args),
      notify: receipt => this.notifyFence(entry, receipt),
      notifyEvidence: receipt =>
        this.submissionEvidence.emit(entry.model.snapshot.sessionId, {
          ...receipt,
          fence: this.readFence({ sessionId: entry.model.snapshot.sessionId }),
        }),
      flush: () => this.flushDelivery(),
    })
  }
  finalMessage(input: ({ sessionId: string } | { nodeId: string }) & FinalMessageSelector) {
    const nodeId = 'nodeId' in input ? input.nodeId : undefined
    // The window is gone: what it left behind is all that remains of it, and the reader should know.
    const closed = nodeId !== undefined && this.ports.membership?.(nodeId) === 'absent'
    const entry =
      'sessionId' in input ? this.entries.get(input.sessionId) : this.nodeBindings.get(input.nodeId)
    const message =
      input.turnId !== undefined
        ? readExactArchivedTurn(
            input as ({ nodeId: string } | { sessionId: string }) & { turnId: string },
            [...this.entries.values()],
            this.ports,
          )
        : closed && input.promptId === undefined
          ? this.readClosedNode(entry, input, nodeId)
          : readRunFinalMessage(entry, input)
    return closed ? { ...message, nodeClosed: true as const } : message
  }
  /**
   * A closed node's lingering entry answers first; when it ended no turn (or its history was
   * cleared), the archive answers, and an ID with nothing kept is no node.
   */
  private readClosedNode(entry: Entry | undefined, input: FinalMessageSelector, nodeId: string) {
    if (entry) {
      try {
        return readRunFinalMessage(entry, input)
      } catch (error) {
        const { code, details } = error as { code?: string; details?: { reason?: string } }
        if (code !== 'agent.final_message_unavailable' || details?.reason !== 'no_ended_turn') {
          throw error
        }
      }
    }
    return this.closedNodeLatest(nodeId)
  }
  /** An unbound closed node answers from what the archive kept; an ID with nothing kept is no node. */
  private closedNodeLatest(nodeId: string) {
    const latest = this.ports.archive?.getLatest(nodeId)
    if (latest?.status === 'found') {
      return finalTurnMessage({ ...latest.record, persistence: { status: 'persisted' } })
    }
    throw latest?.status === 'unavailable'
      ? createAppError('agent.final_message_unavailable', {
          details: { reason: 'archive_unavailable' },
        })
      : createAppError('node.not_found')
  }

  captureLaunchIdentity(sessionId: string, nodeId: string): void {
    const entry = this.entries.get(sessionId)
    if (entry && entry.launchNodeId === null) {
      entry.launchNodeId = nodeId
    }
  }
  clearHistory(nodeId: string) {
    return clearAgentRunHistory(() => this.entries.values(), nodeId, this.ports)
  }

  get(locator: { sessionId: string } | { nodeId: string }): AgentRunSnapshot | null {
    const entry =
      'sessionId' in locator
        ? this.entries.get(locator.sessionId)
        : this.nodeBindings.get(locator.nodeId)
    return entry ? structuredClone(entry.model.snapshot) : null
  }

  readFence(locator: { sessionId: string } | { nodeId: string }): RunStateFence | null {
    const entry =
      'sessionId' in locator
        ? this.entries.get(locator.sessionId)
        : this.nodeBindings.get(locator.nodeId)
    if (!entry) {
      return null
    }
    return projectRunStateFence(entry, this.ports.epoch)
  }
  watchFence(fence: RunStateFence, listener: (receipt: RunStateReceipt) => void): () => void {
    return this.fences.watch(
      fence,
      () => this.readFence({ sessionId: fence.snapshot.sessionId }),
      listener,
    )
  }
  promptIdentity(fence: RunStateFence) {
    return readRunPromptIdentity(
      this.entries.get(fence.snapshot.sessionId),
      fence,
      this.ports.epoch,
    )
  }
  inputTarget(fence: RunStateFence) {
    return readRunInputTarget(this.entries.get(fence.snapshot.sessionId), fence, this.ports.epoch)
  }
  watchSubmissionEvidence(
    fence: RunStateFence,
    listener: (receipt: RunStateReceipt) => void,
  ): () => void {
    return this.submissionEvidence.watch(fence, listener)
  }

  setRuntimeContext(
    sessionId: string,
    context: Pick<Entry, 'remote' | 'launchKind' | 'hookCoverage' | 'hookInstallState'>,
  ): void {
    const entry = this.entries.get(sessionId)
    if (entry && setRunRuntimeContext(entry, context)) {
      this.notifyFence(entry)
    }
  }

  private notifyFence(entry: Entry, receipt: Omit<RunStateReceipt, 'fence'> = {}): void {
    entry.cursor = this.fences.nextCursor()
    this.fences.emit(entry.model.snapshot.sessionId, {
      ...receipt,
      fence: this.readFence({ sessionId: entry.model.snapshot.sessionId }),
    })
  }

  /** Remove an exited incarnation only; late cleanup cannot remove its replacement. */
  retire(input: { sessionId: string; incarnation: string }): boolean {
    const entry = this.entries.get(input.sessionId)
    if (
      !entry ||
      entry.model.incarnation !== input.incarnation ||
      entry.model.snapshot.state !== 'exited'
    ) {
      return false
    }
    entry.cancelExpiry?.()
    disposeRunConversation(entry)
    this.entries.delete(input.sessionId)
    this.fences.emit(input.sessionId, { fence: null })
    this.releaseNodeBinding(entry)
    return true
  }

  private claimNodeBinding(nodeId: string | null, entry: Entry): () => void {
    return claimRunNodeBinding(this.nodeBindings, nodeId, entry, {
      publish: (...args) => this.publish(...args),
      notify: displaced => this.notifyFence(displaced),
    })
  }
  private releaseNodeBinding(entry: Entry): void {
    const nodeId = entry.model.snapshot.nodeId
    if (nodeId !== null && this.nodeBindings.get(nodeId) === entry) {
      this.nodeBindings.delete(nodeId)
    }
  }

  list(filter: AgentRuntimeFilter = {}) {
    return {
      epoch: this.ports.epoch,
      seq: this.sequence,
      ...(this.ports.archive ? { turnArchive: true } : {}),
      agents: listAgentRunSnapshots(this.entries.values(), filter),
    }
  }

  /** Subscribe with the query watermark; replay and registration are synchronous and gap-free. */
  subscribe(
    cursor: { epoch: string; afterSeq: number },
    filter: AgentRuntimeFilter,
    listener: (event: AgentRuntimeEvent | AgentRuntimeResync) => void,
  ): () => void {
    return subscribeAgentRuns(
      this.events,
      this.subscribers,
      this.ports.epoch,
      this.sequence,
      cursor,
      filter,
      listener,
    )
  }

  watermark() {
    return { epoch: this.ports.epoch, seq: this.sequence }
  }
  subscribeContextual(
    cursor: { epoch: string; afterSeq: number },
    listener: (event: ContextualPublication) => void,
  ): () => void {
    return subscribeAgentRuns(
      this.events,
      this.subscribers,
      this.ports.epoch,
      this.sequence,
      cursor,
      {},
      () => {},
      listener,
    )
  }

  dispose(): void {
    for (const listener of this.disposeListeners) {
      listener()
    }
    this.disposeListeners.clear()
    this.fences.dispose()
    this.submissionEvidence.dispose()
    this.subscribers.clear()
    for (const entry of this.entries.values()) {
      entry.cancelExpiry?.()
      disposeRunConversation(entry)
    }
    this.entries.clear()
    this.nodeBindings.clear()
    this.events.length = 0
    this.deliveryQueue.length = 0
  }

  private publish(
    entry: Entry,
    type: AgentRuntimeEvent['type'],
    endedTurn?: AgentRuntimeEvent['endedTurn'],
    flush = true,
    previousBinding?: Binding,
  ): void {
    const item: RetainedEvent = {
      previousBinding,
      projectId: entry.projectId,
      spaceId: entry.spaceId,
      event: {
        type,
        epoch: this.ports.epoch,
        seq: ++this.sequence,
        snapshot: structuredClone(entry.model.snapshot),
        ...(endedTurn ? { endedTurn } : {}),
      },
    }
    this.events.push(item)
    if (this.events.length > this.retention) {
      this.events.shift()
    }
    this.deliveryQueue.push(item)
    if (flush) {
      this.flushDelivery()
    }
  }

  private flushDelivery(): void {
    if (this.delivering) {
      return
    }
    this.delivering = true
    try {
      while (this.deliveryQueue.length) {
        const item = this.deliveryQueue.shift()!
        for (const subscriber of [...this.subscribers]) {
          if (!this.subscribers.has(subscriber)) {
            continue
          }
          try {
            subscriber(item)
          } catch (error) {
            try {
              this.ports.onSubscriberError?.(error)
            } catch {
              /* diagnostics cannot stop delivery */
            }
          }
        }
      }
    } finally {
      this.delivering = false
    }
  }
}
