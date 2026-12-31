import {
  COMPLETED_SPAWN_CLIENT_FEATURES,
  MANAGED_CLAUDE_CLIENT_FEATURES,
  normalizeClientFeatures,
} from '@shared/contracts/controlSurface/clientFeatures'

describe('normalizeClientFeatures', () => {
  it('keeps every known feature and drops one a newer peer may name', () => {
    expect(normalizeClientFeatures(undefined)).toBeUndefined()
    expect(normalizeClientFeatures({})).toEqual({})
    expect(
      normalizeClientFeatures({
        ...MANAGED_CLAUDE_CLIENT_FEATURES,
        ...COMPLETED_SPAWN_CLIENT_FEATURES,
        laterFeatureV1: 'on',
      }),
    ).toEqual({ managedClaudeResumeBindingV1: true, completedSpawnV1: true })
  })

  it.each([null, [], 'on', { managedClaudeResumeBindingV1: 1 }, { completedSpawnV1: false }])(
    'refuses %j',
    value => {
      expect(() => normalizeClientFeatures(value)).toThrow(
        expect.objectContaining({ code: 'common.invalid_input' }),
      )
    },
  )
})
