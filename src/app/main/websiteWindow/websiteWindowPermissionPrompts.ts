import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  BrowserPermissionDecision,
  BrowserProfileScopeInput,
  RespondBrowserPermissionInput,
  WebsiteWindowPermissionPrompt,
} from '../../../shared/contracts/dto'
import type { BrowserProfileStoreResolver } from './websiteWindowBrowserIntegration'
import type { WebsiteWindowRuntime } from './websiteWindowRuntime'
import { findWebsiteWindowRuntimeByContents } from './websiteWindowNavigationOps'
import { resolveWebsiteSessionPartition } from './websiteWindowSessions'

const REQUEST_TIMEOUT_MS = 30_000
const MAX_UNANSWERED_PROMPTS = 32

/** What a decision is about. Two prompts with the same subject are one question. */
interface PermissionSubject {
  scope: BrowserProfileScopeInput
  /** The Electron session: private and shared windows have the same profile key, not the same session. */
  partition: string
  origin: string
  permission: string
}

/** One call of the page. Electron waits for its callback, which is called exactly once. */
interface WaitingRequest {
  callback: (granted: boolean) => void
  timer: ReturnType<typeof setTimeout>
}

interface PermissionPrompt extends PermissionSubject {
  promptId: string
  nodeId: string
  contents: WebContents
  /** Answered, but not settled before the decision is stored. No longer shown. */
  answered: boolean
  waiting: Set<WaitingRequest>
}

function isSameSubject(a: PermissionSubject, b: PermissionSubject): boolean {
  return a.partition === b.partition && a.origin === b.origin && a.permission === b.permission
}

/**
 * Owns the permission questions of the website pages of one app window. A prompt exists while the
 * page now loaded in its node waits for an answer; the renderer shows the list as it is.
 */
export class WebsiteWindowPermissionPrompts {
  /** In the order they were asked. */
  private readonly promptById = new Map<string, PermissionPrompt>()
  /** Prompts that ended without an answer: a click on its way still says what to remember. */
  private readonly unansweredById = new Map<string, PermissionSubject>()
  private readonly documentCount = new WeakMap<WebContents, number>()

  public constructor(
    private readonly options: {
      getBrowserProfileStore?: BrowserProfileStoreResolver
      getRuntimes: () => Iterable<WebsiteWindowRuntime>
      /** Called when the list of a node changed. */
      publish: (nodeId: string) => void
    },
  ) {}

  public list(nodeId: string): WebsiteWindowPermissionPrompt[] {
    return [...this.promptById.values()]
      .filter(prompt => prompt.nodeId === nodeId && !prompt.answered)
      .map(({ promptId, origin, permission }) => ({ promptId, origin, permission }))
  }

  public async request(
    contents: WebContents,
    permission: string,
    requestingUrl: string,
    callback: (granted: boolean) => void,
  ): Promise<void> {
    const runtime = findWebsiteWindowRuntimeByContents(this.options.getRuntimes(), contents)
    const origin = normalizePermissionOrigin(requestingUrl || runtime?.url || '')
    if (!runtime || !origin || !this.options.getBrowserProfileStore) {
      callback(false)
      return
    }

    const { nodeId, sessionMode, profileId } = runtime
    const scope = { sessionMode, profileId }
    const documentNumber = this.documentCount.get(contents)
    let decision: BrowserPermissionDecision | null
    try {
      const store = await this.options.getBrowserProfileStore()
      decision = store.getPermissionDecision(scope, origin, permission)
    } catch {
      callback(false)
      return
    }

    // The page that asked may have gone away while the store opened.
    if (this.documentCount.get(contents) !== documentNumber) {
      callback(false)
      return
    }
    if (decision) {
      callback(decision === 'allow')
      return
    }

    const subject = {
      scope,
      partition: resolveWebsiteSessionPartition(scope),
      origin,
      permission,
    }
    const existing = [...this.promptById.values()].find(
      prompt => prompt.contents === contents && isSameSubject(prompt, subject),
    )
    const prompt: PermissionPrompt = existing ?? {
      ...subject,
      promptId: randomUUID(),
      nodeId,
      contents,
      answered: false,
      waiting: new Set(),
    }
    const waiting: WaitingRequest = {
      callback,
      timer: setTimeout(() => this.expire(prompt, waiting), REQUEST_TIMEOUT_MS),
    }
    prompt.waiting.add(waiting)
    if (!existing) {
      this.promptById.set(prompt.promptId, prompt)
      this.options.publish(nodeId)
    }
  }

  public async answer({
    promptId,
    decision,
    remember,
  }: RespondBrowserPermissionInput): Promise<void> {
    const prompt = this.promptById.get(promptId)
    const subject = prompt ?? this.unansweredById.get(promptId)
    if (!subject || prompt?.answered) {
      return
    }

    this.unansweredById.delete(promptId)
    const granted = decision === 'allow'
    if (!remember) {
      if (prompt) {
        this.settle(prompt, granted)
      }
      return
    }

    if (prompt) {
      prompt.answered = true
      this.options.publish(prompt.nodeId)
    }
    try {
      const store = await this.options.getBrowserProfileStore?.()
      store?.setPermissionDecision(subject.scope, subject.origin, subject.permission, decision)
    } catch {
      // The answer still holds for the pages that wait for it.
    }
    // The decision is written first, so a later request reads it and an earlier one is in the list.
    for (const waitingPrompt of [...this.promptById.values()]) {
      if (isSameSubject(waitingPrompt, subject)) {
        this.settle(waitingPrompt, granted)
      }
    }
  }

  /** The page that `contents` showed is gone: replaced, crashed, or its view was closed. */
  public endDocument(contents: WebContents): void {
    this.documentCount.set(contents, (this.documentCount.get(contents) ?? 0) + 1)
    for (const prompt of [...this.promptById.values()]) {
      if (prompt.contents === contents) {
        this.cancel(prompt)
      }
    }
  }

  public dispose(): void {
    for (const prompt of [...this.promptById.values()]) {
      this.cancel(prompt)
    }
    this.unansweredById.clear()
  }

  private expire(prompt: PermissionPrompt, request: WaitingRequest): void {
    if (prompt.waiting.size === 1) {
      this.cancel(prompt)
      return
    }
    prompt.waiting.delete(request)
    request.callback(false)
  }

  private cancel(prompt: PermissionPrompt): void {
    if (!prompt.answered) {
      const { promptId, scope, partition, origin, permission } = prompt
      this.unansweredById.set(promptId, { scope, partition, origin, permission })
      const [oldest] = this.unansweredById.keys()
      if (oldest !== undefined && this.unansweredById.size > MAX_UNANSWERED_PROMPTS) {
        this.unansweredById.delete(oldest)
      }
    }
    this.settle(prompt, false)
  }

  /** The only end of a prompt. */
  private settle(prompt: PermissionPrompt, granted: boolean): void {
    this.promptById.delete(prompt.promptId)
    for (const request of prompt.waiting) {
      clearTimeout(request.timer)
      request.callback(granted)
    }
    prompt.waiting.clear()
    if (!prompt.answered) {
      this.options.publish(prompt.nodeId)
    }
  }
}

function normalizePermissionOrigin(value: string): string {
  try {
    return new URL(value).origin
  } catch {
    return value.trim()
  }
}
