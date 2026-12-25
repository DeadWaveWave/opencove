import { describe, expect, it } from 'vitest'
import type { TerminalNodeData } from '../../../../src/contexts/workspace/presentation/renderer/types'
import {
  advanceReply,
  canReplyInPlace,
  EMPTY_REPLY,
  isReplyDelivered,
  resolveReplyFailure,
  selectReplyRecipients,
  type ReplyEvent,
} from '../../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/glance/sessionReply'
import type { AppErrorCode } from '../../../../src/shared/contracts/dto/error'
import { createAppError } from '../../../../src/shared/errors/appError'
import { reviveRendererAppError } from '../../../../src/shared/errors/rendererAppError'

const run = (...events: ReplyEvent[]) => events.reduce(advanceReply, EMPTY_REPLY)
const edit = (text: string): ReplyEvent => ({ type: 'edit', text })
const send = (...nodeIds: string[]): ReplyEvent => ({ type: 'send', nodeIds })
const delivered = (nodeId: string): ReplyEvent => ({
  type: 'settle',
  nodeId,
  delivery: { status: 'delivered' },
})
const refused = (nodeId: string): ReplyEvent => ({
  type: 'settle',
  nodeId,
  delivery: { status: 'failed', failure: 'busy' },
})
const everyone = (...nodeIds: string[]) => nodeIds.map(nodeId => ({ nodeId, canReceive: true }))

describe('a reply', () => {
  it('keeps the text until it has arrived', () => {
    expect(run(edit('go'), send('a')).text).toBe('go')
    expect(run(edit('go'), send('a'), refused('a')).text).toBe('go')
    const done = run(edit('go'), send('a'), delivered('a'))
    expect(done.text).toBe('')
    expect(isReplyDelivered(done)).toBe(true)
  })

  it('goes again only to those who did not get it', () => {
    const partly = run(edit('go'), send('a', 'b'), delivered('a'), refused('b'))
    expect(partly.text).toBe('go')
    expect(selectReplyRecipients(partly, everyone('a', 'b'))).toEqual(['b'])
    // Rewording it does not make it news for the one who has it.
    expect(selectReplyRecipients(advanceReply(partly, edit('go on')), everyone('a', 'b'))).toEqual([
      'b',
    ])
    expect(run(edit('go'), send('a', 'b'), delivered('a'), refused('b'), edit(''))).toEqual(
      EMPTY_REPLY,
    )
  })

  it('starts over with the next words once everyone has it', () => {
    const next = run(edit('one'), send('a'), delivered('a'), edit('two'))
    expect(next).toEqual({ text: 'two', deliveries: {} })
  })

  it('is not sent twice, empty, or to an agent that waits for you', () => {
    expect(selectReplyRecipients(run(edit(' \n')), everyone('a'))).toEqual([])
    expect(selectReplyRecipients(run(edit('go'), send('a')), everyone('a'))).toEqual([])
    expect(
      selectReplyRecipients(run(edit('go')), [
        { nodeId: 'a', canReceive: false },
        { nodeId: 'b', canReceive: true },
      ]),
    ).toEqual(['b'])
  })
})

describe('why a message did not arrive', () => {
  const failure = (code: AppErrorCode, details: Record<string, unknown> = {}) =>
    resolveReplyFailure(createAppError(code, { details }))

  it('names the refusal', () => {
    expect(failure('agent.blocked')).toBe('waiting')
    expect(failure('agent.delivery_unsettled')).toBe('busy')
    expect(failure('agent.state_unknown')).toBe('notReady')
    expect(failure('agent.prompt_unsupported')).toBe('unsupported')
    expect(failure('agent.prompt_timeout')).toBe('noAnswer')
    expect(failure('worker.unavailable')).toBe('other')
  })

  it('never says "not sent" about a message that was entered', () => {
    expect(
      failure('agent.prompt_stalled', {
        pasteDispatchAttempted: true,
        submitDispatchAttempted: true,
      }),
    ).toBe('unconfirmed')
    expect(
      failure('agent.not_running', {
        pasteDispatchAttempted: true,
        submitDispatchAttempted: false,
      }),
    ).toBe('pasted')
  })
})

describe('a message whose answer got lost', () => {
  it('may have arrived, so it is not called "not sent"', () => {
    // What the renderer gets when the Worker went away, or took longer than the app waits.
    const lost = { code: 'common.unexpected', details: { reason: 'transportFailure' } }
    expect(resolveReplyFailure(reviveRendererAppError(lost))).toBe('lost')
    // What the browser gives the web app when the connection breaks.
    expect(resolveReplyFailure(new TypeError('Failed to fetch'))).toBe('lost')
  })
})

describe('canReplyInPlace', () => {
  const agent = (over: Partial<TerminalNodeData> = {}, provider = 'claude-code') =>
    ({
      kind: 'agent',
      sessionId: 's1',
      status: 'running',
      agent: { provider },
      agentRuntimeObservation: {
        status: 'standby',
        source: 'claude_hook',
        hookInstallState: 'installed',
        degraded: false,
      },
      ...over,
    }) as unknown as TerminalNodeData

  it('needs a live agent whose hooks report its turns', () => {
    expect(canReplyInPlace(agent())).toBe(true)
    expect(canReplyInPlace(agent({ status: 'exited' }))).toBe(false)
    expect(canReplyInPlace(agent({ sessionId: '' }))).toBe(false)
    expect(canReplyInPlace(agent({ agentRuntimeObservation: null }))).toBe(false)
    expect(canReplyInPlace(agent({}, 'opencode'))).toBe(false)
    expect(canReplyInPlace({ kind: 'terminal', agent: null } as unknown as TerminalNodeData)).toBe(
      false,
    )
  })
})
