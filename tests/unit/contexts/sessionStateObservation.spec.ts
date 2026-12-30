// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { AGENT_PROVIDER_IDS } from '../../../src/shared/contracts/dto/agent'
import { createSessionFileStateWatcher } from '../../../src/contexts/agent/infrastructure/watchers/SessionFileStateWatcherFactory'
import { resolveSessionStateObservationKind } from '../../../src/contexts/terminal/presentation/main-ipc/sessionStateWatcherProvider'

describe('session state observation table', () => {
  it('declares how every provider is observed', () => {
    expect(
      Object.fromEntries(
        AGENT_PROVIDER_IDS.map(provider => [
          provider,
          resolveSessionStateObservationKind(provider),
        ]),
      ),
    ).toEqual({
      'claude-code': 'session-file',
      codex: 'session-file',
      opencode: 'provider-api',
      pi: 'session-file',
      kimi: 'session-file',
      antigravity: 'program-status',
    })
  })

  it('creates no session-file watcher for a provider observed another way', () => {
    expect(
      createSessionFileStateWatcher({
        provider: 'opencode',
        sessionId: 'session-1',
        filePath: '/tmp/not-used.json',
        launchMode: 'new',
        onState: () => undefined,
        onUnavailable: () => undefined,
        onError: () => undefined,
      }),
    ).toBeNull()
  })
})
