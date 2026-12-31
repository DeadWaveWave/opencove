// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { executeUnmanagedFault as execute, failures } from './managedClaudeUnmanagedFaultHarness'

describe('unowned launch failure compatibility', () => {
  it.each(
    failures.flatMap(failure =>
      (['claude-code', 'codex'] as const).map(provider => ({ failure, provider })),
    ),
  )(
    'keeps the result and effects of a launch without a binding: $provider / $failure',
    async config => {
      // No intent: a launch of a node without an owner keeps no binding.
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
      try {
        const baseline = await execute({ ...config, wrapped: false })
        expect(await execute({ ...config, wrapped: true })).toEqual(baseline)
        expect(baseline.effects).not.toContain('activation')
        expect(baseline.effects).not.toContain('reference')
        expect(baseline.effects).not.toContain('managedKill')
      } finally {
        vi.useRealTimers()
      }
    },
  )
})
