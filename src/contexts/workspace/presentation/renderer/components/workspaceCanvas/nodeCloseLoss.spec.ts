import { describe, expect, it } from 'vitest'
import type { TerminalNodeData } from '../../types'
import { resolveNodeCloseLoss } from './nodeCloseLoss'

const windowOf = (data: Partial<TerminalNodeData>): TerminalNodeData =>
  ({
    sessionId: '',
    title: 'window',
    kind: 'terminal',
    status: null,
    agent: null,
    task: null,
    note: null,
    role: null,
    ...data,
  }) as TerminalNodeData

const agentOf = (status: TerminalNodeData['status']) => windowOf({ kind: 'agent', status })

describe('what closing a window loses for good', () => {
  it.each([
    ['an agent that works', agentOf('running'), 'agentTurn'],
    ['an agent that waits for you', agentOf('waiting'), 'agentTurn'],
    ['a note with text', windowOf({ kind: 'note', note: { text: 'Buy milk' } }), 'note'],
    [
      'a task',
      windowOf({ kind: 'task', task: { requirement: '' } as TerminalNodeData['task'] }),
      'task',
    ],
    ['a role', windowOf({ kind: 'role', role: { input: '' } as TerminalNodeData['role'] }), 'role'],
  ])('%s', (_name, data, loss) => {
    expect(resolveNodeCloseLoss(data)).toBe(loss)
  })

  it.each([
    ['an agent that finished its turn', agentOf('standby')],
    ['an agent that ended', agentOf('exited')],
    ['an agent that failed', agentOf('failed')],
    ['a plain terminal', windowOf({ status: 'running' })],
    ['an empty note', windowOf({ kind: 'note', note: { text: ' \n' } })],
    ['a website', windowOf({ kind: 'website' })],
    ['a document, which saves itself', windowOf({ kind: 'document' })],
    ['an image', windowOf({ kind: 'image' })],
  ])('nothing: %s', (_name, data) => {
    expect(resolveNodeCloseLoss(data)).toBeNull()
  })
})
