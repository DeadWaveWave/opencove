import { createHash, randomBytes } from 'node:crypto'

const WEB_SESSION_COOKIE_NAME = 'opencove_session'
const WEB_SESSION_TICKET_TTL_MS = 60_000
const WEB_SESSION_TTL_MS = 8 * 60 * 60 * 1000

export const WEB_SESSION_TICKET_MAX_AGE_SECONDS = Math.round(WEB_SESSION_TICKET_TTL_MS / 1000)
export const WEB_SESSION_MAX_AGE_SECONDS = Math.round(WEB_SESSION_TTL_MS / 1000)

function nowMs(now: Date): number {
  return now.getTime()
}

function toIso(ms: number): string {
  return new Date(ms).toISOString()
}

function normalizeRedirectPath(value: string | null): string {
  if (!value) {
    return '/'
  }

  const trimmed = value.trim()
  if (!trimmed.startsWith('/')) {
    return '/'
  }

  // Avoid open redirects (no schema, no host).
  if (trimmed.startsWith('//')) {
    return '/'
  }

  return trimmed
}

type TicketRecord = {
  redirectPath: string
  expiresAtMs: number
  generation: number
  /** Issued to an agent's session grant, not to the app or to a person who signed in. */
  byAgent: boolean
}

type SessionRecord = {
  expiresAtMs: number
  generation: number
  /** Opened by a ticket an agent was issued. */
  byAgent: boolean
}

export interface IssuedWebSessionTicket {
  ticket: string
  expiresAt: string
}

export class WebSessionManager {
  private readonly tickets = new Map<string, TicketRecord>()
  private readonly sessions = new Map<string, SessionRecord>()
  private readonly invalidations = new Set<() => void>()
  public onInvalidate(listener: () => void): () => void {
    this.invalidations.add(listener)
    return () => {
      this.invalidations.delete(listener)
    }
  }
  public cookieExpiresAt(cookieValue: string): number | undefined {
    return this.sessions.get(cookieValue)?.expiresAtMs
  }
  private notifyInvalidation(): void {
    for (const listener of [...this.invalidations]) {
      listener()
    }
  }
  private generation = 0
  /**
   * Sessions an agent's ticket opened keep a generation line of their own (negative numbers), so
   * they end alone and their open streams are named by it.
   */
  private agentGeneration = -1
  private agentSessionsAllowed = true
  private readonly sessionCookieName: string

  public constructor(profileScope?: string) {
    // Cookies are shared across ports. Independent Worker profiles must coexist
    // in one browser without replacing each other's login session.
    this.sessionCookieName = profileScope
      ? `${WEB_SESSION_COOKIE_NAME}_${createHash('sha256').update(profileScope).digest('hex').slice(0, 16)}`
      : WEB_SESSION_COOKIE_NAME
  }

  public cookieName(): string {
    return this.sessionCookieName
  }

  private currentGeneration(byAgent: boolean): number {
    return byAgent ? this.agentGeneration : this.generation
  }

  public issueTicket(
    now: Date,
    redirectPath: string | null,
    { byAgent = false }: { byAgent?: boolean } = {},
  ): IssuedWebSessionTicket {
    const expiresAtMs = nowMs(now) + WEB_SESSION_TICKET_TTL_MS
    const ticket = randomBytes(24).toString('base64url')
    this.tickets.set(ticket, {
      expiresAtMs,
      redirectPath: normalizeRedirectPath(redirectPath),
      generation: this.currentGeneration(byAgent),
      byAgent,
    })

    return {
      ticket,
      expiresAt: toIso(expiresAtMs),
    }
  }

  public claimTicket(
    now: Date,
    ticket: string,
  ): { cookieValue: string; expiresAt: string; redirectPath: string } | null {
    const record = this.tickets.get(ticket)
    if (!record) {
      return null
    }

    this.tickets.delete(ticket)

    if (
      record.expiresAtMs <= nowMs(now) ||
      record.generation !== this.currentGeneration(record.byAgent) ||
      (record.byAgent && !this.agentSessionsAllowed)
    ) {
      return null
    }

    const session = this.issueSession(now, { byAgent: record.byAgent })
    return { ...session, redirectPath: record.redirectPath }
  }

  public issueSession(
    now: Date,
    { byAgent = false }: { byAgent?: boolean } = {},
  ): { cookieValue: string; expiresAt: string } {
    const expiresAtMs = nowMs(now) + WEB_SESSION_TTL_MS
    const cookieValue = randomBytes(32).toString('base64url')
    this.sessions.set(cookieValue, {
      expiresAtMs,
      generation: this.currentGeneration(byAgent),
      byAgent,
    })

    return {
      cookieValue,
      expiresAt: toIso(expiresAtMs),
    }
  }

  public resolveCookieGeneration(now: Date, cookieValue: string): number | null {
    const record = this.sessions.get(cookieValue)
    if (!record) {
      return null
    }

    if (
      record.expiresAtMs <= nowMs(now) ||
      record.generation !== this.currentGeneration(record.byAgent)
    ) {
      this.sessions.delete(cookieValue)
      return null
    }

    return record.generation
  }

  public validateCookie(now: Date, cookieValue: string): boolean {
    return this.resolveCookieGeneration(now, cookieValue) !== null
  }

  /**
   * Whether an agent may open a Web session now: the person's settings (the Operator level with
   * the Worker setting on). A Web session acts as the person, so one an agent opened must not
   * outlive that: turning it off ends those sessions and tickets, and only those.
   */
  public setAgentSessionsAllowed(allowed: boolean): { previousGeneration: number } | null {
    this.agentSessionsAllowed = allowed
    return allowed ? null : this.endAgentSessions()
  }

  /** Ends what an agent's ticket opened; the generation returned names its open streams. */
  public endAgentSessions(): { previousGeneration: number } | null {
    let ended = false
    for (const [ticket, record] of this.tickets) {
      if (record.byAgent) {
        this.tickets.delete(ticket)
        ended = true
      }
    }
    for (const [cookieValue, record] of this.sessions) {
      if (record.byAgent) {
        this.sessions.delete(cookieValue)
        ended = true
      }
    }
    if (!ended) {
      return null
    }
    const previousGeneration = this.agentGeneration
    this.agentGeneration -= 1
    this.notifyInvalidation()
    return { previousGeneration }
  }

  public invalidateAll(): { previousGeneration: number; generation: number } {
    const previousGeneration = this.generation
    this.generation += 1
    this.agentGeneration -= 1
    this.tickets.clear()
    this.sessions.clear()
    this.notifyInvalidation()
    return { previousGeneration, generation: this.generation }
  }

  public expireCookie(cookieValue: string): void {
    this.sessions.delete(cookieValue)
    this.notifyInvalidation()
  }

  public cleanup(now: Date): void {
    const timestamp = nowMs(now)

    for (const [ticket, record] of this.tickets) {
      if (record.expiresAtMs <= timestamp) {
        this.tickets.delete(ticket)
      }
    }

    for (const [cookieValue, record] of this.sessions) {
      if (record.expiresAtMs <= timestamp) {
        this.expireCookie(cookieValue)
      }
    }
  }
}

export function buildWebSessionCookieHeader(options: {
  cookieName: string
  cookieValue: string
  maxAgeSeconds: number
}): string {
  const base = `${options.cookieName}=${options.cookieValue}`
  return `${base}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${options.maxAgeSeconds}`
}

export function buildWebSessionClearCookieHeader(options: { cookieName: string }): string {
  return `${options.cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`
}
