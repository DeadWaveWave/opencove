import { expect, it } from 'vitest'
import { assertManagedClaudeStopAllowed } from '../../../src/app/main/controlSurface/managedClaudeCompatibility'
import type { PersistenceStore } from '../../../src/platform/persistence/sqlite/PersistenceStore'
import { context } from './managedClaudeLaunchCompatibility.helpers'

// A plain kill of a terminal, also from a window of this version, declares nothing.
it('stops the runtime of a managed agent only for a caller that knows about it', () => {
  const store = {
    managedClaudeNodeIdForRuntime: id => (id === 'live' ? 'owned' : null),
  } as PersistenceStore
  expect(() => assertManagedClaudeStopAllowed(context, store, 'live')).not.toThrow()
  expect(() =>
    assertManagedClaudeStopAllowed({ ...context, clientFeatures: {} }, store, 'live'),
  ).toThrow(
    expect.objectContaining({
      details: expect.objectContaining({ reason: 'clientUpgradeRequired' }),
    }),
  )
  expect(() =>
    assertManagedClaudeStopAllowed({ ...context, clientFeatures: {} }, store, 'unowned'),
  ).not.toThrow()
})
