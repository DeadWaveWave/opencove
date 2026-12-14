import { expect, test } from '@playwright/test'
import {
  personCli,
  persistedSettings,
  withAgentRequest,
  type CliCaller,
} from './agent-requests.helpers'
import type { WorkerFixture } from './fixture'

test.setTimeout(120_000)

type Envelope = { ok: boolean; value?: unknown; error?: { code?: string } }

/** Claims a ticket the way a browser does and returns the session cookie it sets. */
async function claim(worker: WorkerFixture, ticket: string): Promise<string> {
  const claimed = await fetch(
    `${worker.endpoint()}/auth/claim?ticket=${encodeURIComponent(ticket)}`,
    { redirect: 'manual' },
  )
  const cookie = claimed.headers.get('set-cookie')?.split(';')[0]
  expect(typeof cookie, 'the claim sets a session cookie').toBe('string')
  return cookie!
}

/** One request of the Web session: same-origin, with its cookie and no bearer token. */
async function withCookie(
  worker: WorkerFixture,
  cookie: string,
  request: { kind: 'query' | 'command'; id: string; payload: unknown },
): Promise<Envelope> {
  const origin = worker.endpoint()
  const response = await fetch(`${origin}/invoke`, {
    method: 'POST',
    headers: { cookie, origin, 'content-type': 'application/json' },
    body: JSON.stringify(request),
  })
  return (await response.json()) as Envelope
}

const whoami = { kind: 'query', id: 'system.whoami', payload: {} } as const
const turnOn = {
  kind: 'command',
  id: 'settings.set',
  payload: { changes: [{ key: 'agentWorkerAccess', value: true }] },
} as const

async function agentWebSession(worker: WorkerFixture, cli: CliCaller) {
  const issued = await cli.run(['api', 'call', 'auth.issueWebSessionTicket', '--input', '{}'])
  expect(issued.status, 'the agent is issued a ticket').toBe(0)
  const ticket = issued.json().ticket as unknown
  expect(typeof ticket).toBe('string')
  const cookie = await claim(worker, ticket as string)
  const before = await withCookie(worker, cookie, whoami)
  expect(before.ok, JSON.stringify(before.error ?? null)).toBe(true)
  return cookie
}

async function expectEnded(worker: WorkerFixture, cookie: string) {
  const after = await withCookie(worker, cookie, whoami)
  expect(after.ok).toBe(false)
  expect(after.error?.code).toBe('control_surface.unauthorized')
  const raised = await withCookie(worker, cookie, turnOn)
  expect(raised.ok).toBe(false)
  expect(raised.error?.code).toBe('control_surface.unauthorized')
}

test("a Web session opened from an agent's ticket ends when a person turns the Worker setting off", async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const cookie = await agentWebSession(worker, cli)

    const off = await personCli(worker, ['settings', 'set', 'agentWorkerAccess', 'false'])
    expect(off.status, off.stderr).toBe(0)

    await expectEnded(worker, cookie)
    expect((await persistedSettings(worker)).agentWorkerAccess).toBe(false)
  })
})

test("a Web session opened from an agent's ticket ends when a person lowers the agent control level", async () => {
  await withAgentRequest({}, async ({ worker, cli }) => {
    const cookie = await agentWebSession(worker, cli)

    const lowered = await personCli(worker, [
      'settings',
      'set',
      'agentControlLevel',
      'collaborator',
    ])
    expect(lowered.status, lowered.stderr).toBe(0)

    await expectEnded(worker, cookie)
    const settings = await persistedSettings(worker)
    expect(settings.agentControlLevel).toBe('collaborator')
    expect(settings.agentWorkerAccess).toBe(true)
  })
})

test("a Web session opened from the person's ticket stays when the Worker setting is turned off", async () => {
  await withAgentRequest({}, async ({ worker }) => {
    const { ticket } = await worker.invoke<{ ticket: string }>(
      'auth.issueWebSessionTicket',
      {},
      'query',
    )
    expect(typeof ticket).toBe('string')
    const cookie = await claim(worker, ticket)
    expect((await withCookie(worker, cookie, whoami)).ok).toBe(true)

    const off = await personCli(worker, ['settings', 'set', 'agentWorkerAccess', 'false'])
    expect(off.status, off.stderr).toBe(0)

    const after = await withCookie(worker, cookie, whoami)
    expect(after.ok, JSON.stringify(after.error ?? null)).toBe(true)
  })
})
