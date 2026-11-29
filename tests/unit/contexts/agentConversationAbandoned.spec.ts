import { describe, expect, it } from 'vitest'
import { isAgentConversationAbandoned } from '../../../src/app/main/controlSurface/handlers/sessionPrepareOrReviveShared'

describe('isAgentConversationAbandoned', () => {
  it('is true only for the status recovery writes when it gives up on a conversation', () => {
    expect(isAgentConversationAbandoned('stopped')).toBe(true)
  })

  it.each(['running', 'standby', 'waiting', 'restoring', 'exited', 'failed', null])(
    'is false for %s, so recovery still resumes the agent',
    status => {
      expect(isAgentConversationAbandoned(status)).toBe(false)
    },
  )
})
