import type { WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type {
  BrowserPermissionDecision,
  BrowserProfileScopeInput,
  RespondBrowserPermissionInput,
  WebsiteWindowPermissionPrompt,
} from '../../../shared/contracts/dto'
import {
  combinePermissionDecisions,
  resolveCheckedPermission,
  resolveRequestedPermissions,
  shouldPersistPassiveBrowserData,
} from '../../../contexts/browser/domain'
import type { BrowserProfileStoreResolver } from './websiteWindowBrowserIntegration'
import type { WebsiteWindowRuntime } from './websiteWindowRuntime'
import { findWebsiteWindowRuntimeByContents } from './websiteWindowNavigationOps'
import { resolveWebsiteSessionPartition } from './websiteWindowSessions'
import type { WebsitePermissionCheck, WebsitePermissionRequest } from './websiteWindowView'

type BrowserProfileStore = Awaited<ReturnType<BrowserProfileStoreResolver>>

const REQUEST_TIMEOUT_MS = 5 * 60_000
const MAX_UNANSWERED_PROMPTS = 32

/** The site a decision is about, in the Electron session it was made in. */
interface PermissionSite {
  scope: BrowserProfileScopeInput
  /** Private and shared windows have the same profile key, not the same session. */
  partition: string
  /** Empty for a frame without an origin of its own. That is nobody in particular. */
  origin: string
}

/** What a decision is about. Two prompts with the same subject are one question. */
interface PermissionSubject extends PermissionSite {
  /** The site a person is told about: also for a frame without an origin, when its address has one. */
  shownOrigin: string | null
  permissions: string[]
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

function isSameSite(a: PermissionSite, b: PermissionSite): boolean {
  return a.partition === b.partition && a.origin === b.origin
}

/** Whether an answer may be kept. Without an origin there is no site to keep it for. */
function canRemember({ scope, origin }: PermissionSite): boolean {
  return shouldPersistPassiveBrowserData(scope) && origin !== ''
}

/**
 * Owns the permission questions of the website pages of one app window, and what a page is told
 * about its permissions. A prompt exists while the page now loaded in its node waits for an answer;
 * the renderer shows the list as it is.
 */
export class WebsiteWindowPermissionPrompts {
  /** In the order they were asked. */
  private readonly promptById = new Map<string, PermissionPrompt>()
  /** Prompts that ended without an answer: a click on its way still says what to remember. */
  private readonly unansweredById = new Map<string, PermissionSubject>()
  private readonly documentCount = new WeakMap<WebContents, number>()
  /** What the page now loaded got as its last answer, when that was a yes: `<origin> <name>`. */
  private readonly allowedInDocument = new WeakMap<WebContents, Set<string>>()
  /** Set once it is open: a permission check cannot wait. */
  private store: BrowserProfileStore | null = null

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
      .map(prompt => ({
        promptId: prompt.promptId,
        origin: prompt.shownOrigin,
        permissions: prompt.permissions,
        canRemember: canRemember(prompt),
      }))
  }

  /** Opens the store of the remembered answers, so that the first check of a page can read them. */
  public async openStore(): Promise<BrowserProfileStore | null> {
    this.store = (await this.options.getBrowserProfileStore?.()) ?? null
    return this.store
  }

  /**
   * Whether a person allowed this: the page is told so, and some powers need no more than that.
   * Electron has no third answer, so a page that never asked reads "denied" too.
   */
  public check({
    contents,
    scope,
    permission,
    mediaType,
    requestingOrigin,
  }: WebsitePermissionCheck): boolean {
    const name = resolveCheckedPermission(permission, mediaType)
    const origin = toOrigin(requestingOrigin)
    if (name === null || origin === '') {
      return false
    }

    const site = { scope, partition: resolveWebsiteSessionPartition(scope), origin }
    const remembered = this.readRemembered(site, name)
    return remembered
      ? remembered === 'allow'
      : contents !== null && this.isAllowedInDocument(contents, origin, name)
  }

  public async request({
    contents,
    scope,
    permission,
    mediaTypes,
    requestingOrigin,
    requestingUrl,
    callback,
  }: WebsitePermissionRequest): Promise<void> {
    const runtime = findWebsiteWindowRuntimeByContents(this.options.getRuntimes(), contents)
    if (!runtime || !this.options.getBrowserProfileStore) {
      callback(false)
      return
    }

    const { nodeId } = runtime
    const origin = toOrigin(requestingOrigin)
    const site = { scope, partition: resolveWebsiteSessionPartition(scope), origin }
    const names = resolveRequestedPermissions(permission, mediaTypes)
    const documentNumber = this.documentCount.get(contents)
    try {
      await this.openStore()
    } catch {
      callback(false)
      return
    }

    // The page that asked may have gone away while the store opened.
    if (this.documentCount.get(contents) !== documentNumber) {
      callback(false)
      return
    }
    const decisions = names.map(name => this.readRemembered(site, name))
    const decision = combinePermissionDecisions(decisions)
    if (decision) {
      callback(decision === 'allow')
      return
    }
    // Electron also sends a request for every notification that an allowed page shows.
    if (
      permission === 'notifications' &&
      this.isAllowedInDocument(contents, origin, 'notifications')
    ) {
      callback(true)
      return
    }

    const subject = {
      ...site,
      shownOrigin: origin || toOrigin(requestingUrl) || null,
      permissions: names.filter((_name, index) => !decisions[index]),
    }
    const existing = [...this.promptById.values()].find(
      prompt =>
        prompt.contents === contents &&
        isSameSite(prompt, subject) &&
        prompt.shownOrigin === subject.shownOrigin &&
        prompt.permissions.join() === subject.permissions.join(),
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
    if (!remember || !canRemember(subject)) {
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
      const store = await this.openStore()
      for (const permission of subject.permissions) {
        store?.setPermissionDecision(subject.scope, subject.origin, permission, decision)
      }
    } catch {
      // The answer still holds for the pages that wait for it.
    }
    // The decision is written first, so a later request reads it and an earlier one is in the list.
    for (const waitingPrompt of [...this.promptById.values()]) {
      if (isSameSite(waitingPrompt, subject)) {
        const outcome = combinePermissionDecisions(
          waitingPrompt.permissions.map(permission =>
            subject.permissions.includes(permission)
              ? decision
              : this.readRemembered(subject, permission),
          ),
        )
        if (outcome) {
          this.settle(waitingPrompt, outcome === 'allow')
        }
      }
    }
  }

  /** The page that `contents` showed is gone: replaced, crashed, or its view was closed. */
  public endDocument(contents: WebContents): void {
    this.documentCount.set(contents, (this.documentCount.get(contents) ?? 0) + 1)
    this.allowedInDocument.delete(contents)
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

  private readRemembered(
    site: PermissionSite,
    permission: string,
  ): BrowserPermissionDecision | null {
    if (!this.store || !canRemember(site)) {
      return null
    }
    try {
      return this.store.getPermissionDecision(site.scope, site.origin, permission)
    } catch {
      return null
    }
  }

  private isAllowedInDocument(contents: WebContents, origin: string, permission: string): boolean {
    return this.allowedInDocument.get(contents)?.has(`${origin} ${permission}`) === true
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
      const { promptId, scope, partition, origin, shownOrigin, permissions } = prompt
      this.unansweredById.set(promptId, { scope, partition, origin, shownOrigin, permissions })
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
    const allowed = this.allowedInDocument.get(prompt.contents) ?? new Set()
    this.allowedInDocument.set(prompt.contents, allowed)
    for (const permission of prompt.permissions) {
      const key = `${prompt.origin} ${permission}`
      if (granted && prompt.origin !== '') {
        allowed.add(key)
      } else {
        allowed.delete(key)
      }
    }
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

/** The origin of an address, empty when it has none, such as `about:blank` or an opaque origin. */
function toOrigin(address: string): string {
  try {
    const { origin } = new URL(address)
    return origin === 'null' ? '' : origin
  } catch {
    return ''
  }
}
