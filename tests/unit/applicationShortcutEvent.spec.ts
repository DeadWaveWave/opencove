import { describe, expect, it } from 'vitest'
import {
  isApplicationShortcutEvent,
  type ApplicationShortcutEvent,
} from '../../src/shared/contracts/applicationShortcut'

describe('application shortcut event guard', () => {
  it.each<ApplicationShortcutEvent>([
    { type: 'close-node', target: { kind: 'canvas-focus' } },
    { type: 'close-node', target: { kind: 'node', nodeId: 'website-a' } },
    { type: 'quit-armed' },
    { type: 'quit-cancelled' },
  ])('accepts %j', event => {
    expect(isApplicationShortcutEvent(event)).toBe(true)
  })

  it.each([
    null,
    'close-selected-node',
    {},
    { type: 'close-node' },
    { type: 'close-node', target: null },
    { type: 'close-node', target: 'canvas-focus' },
    { type: 'close-node', target: { kind: 'unknown' } },
    { type: 'close-node', target: { kind: 'node' } },
    { type: 'close-node', target: { kind: 'node', nodeId: ' ' } },
    { type: 'close-node', target: { kind: 'node', nodeId: 1 } },
  ])('rejects %j, so a close request always names its target', value => {
    expect(isApplicationShortcutEvent(value)).toBe(false)
  })
})
