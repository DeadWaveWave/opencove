import { describe, expect, it } from 'vitest'
import { normalizeAgentSettings } from '@contexts/settings/domain/agentSettings'
import type { PersistedAppState } from '@contexts/workspace/presentation/renderer/types'
import { content } from '@contexts/workspace/presentation/renderer/utils/persistence/publicationState'
import { parsePersistedStateValue } from '@contexts/workspace/presentation/renderer/utils/persistence/read'
import { canonicalizePersistedAppState } from '@shared/sync/canonicalizePersistedAppState'
import { mergePersistedAppStates } from '@shared/sync/mergePersistedAppStates'
import { normalizePersistedAppState } from '@shared/sync/persistedAppStateStorage'
import { isPersistedAppState } from '@shared/sync/persistedAppStateValidation'
import { normalizePersistedAppStateForMerge } from '@shared/sync/normalizePersistedAppStateForMerge'
import { mergeAgentSettings } from '@contexts/settings/domain'
import {
  enumerateStoredDocuments,
  generateStoredDocument,
  listDifferences,
  type GeneratedDocument,
} from '../../support/convergence/generatedDocuments'

/**
 * One stored document has one durable content, whichever owner read it: the merge normalizer, the
 * storage normalizer or renderer hydration. When two of them disagree, a client refuses the very
 * snapshot its own save produced and stops saving for good (#986).
 */
const GENERATED = Array.from({ length: 120 }, (_, seed) => generateStoredDocument(seed + 1))
const DOCUMENTS = [...enumerateStoredDocuments(), ...GENERATED]

const durable = (state: unknown): unknown => JSON.parse(content(state as PersistedAppState))
const hydrate = (state: unknown): PersistedAppState => parsePersistedStateValue(state).state!
const forMerge = (state: unknown) =>
  normalizePersistedAppStateForMerge(state, normalizeAgentSettings)!
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object'

/** Every place where the two forms of a document differ. */
function differences(
  documents: readonly GeneratedDocument[],
  forms: (state: Record<string, unknown>) => [unknown, unknown],
): string[] {
  return documents.flatMap(({ label, state }) =>
    listDifferences(...forms(state)).map(difference => `${label}  ->  ${difference}`),
  )
}

describe('durable content of a stored document', () => {
  it('covers documents the adapters accept', () => {
    expect(DOCUMENTS.length).toBeGreaterThan(GENERATED.length + 30)
    expect(
      DOCUMENTS.filter(({ state }) => !isPersistedAppState(state, isRecord)).map(
        ({ label }) => label,
      ),
    ).toEqual([])
  })

  it('loses no field of a complete document', () => {
    const [{ state }] = DOCUMENTS as [GeneratedDocument]
    expect(listDifferences(forMerge(state), state)).toEqual([])
  })

  it('is the same after renderer hydration', { timeout: 20_000 }, () => {
    expect(differences(DOCUMENTS, state => [durable(hydrate(state)), durable(state)])).toEqual([])
  })

  it('is the same after storage', () => {
    expect(
      differences(DOCUMENTS, state => [durable(normalizePersistedAppState(state)), durable(state)]),
    ).toEqual([])
  })

  it('does not change when it is normalized again', () => {
    const canonical = (state: unknown) =>
      JSON.parse(JSON.stringify(canonicalizePersistedAppState(state, normalizeAgentSettings)))
    expect(
      differences(DOCUMENTS, state => {
        const once = canonical(state)
        return [canonical(once), once]
      }),
    ).toEqual([])
  })

  it('stays acceptable to every adapter after hydration', () => {
    expect(
      DOCUMENTS.filter(({ state }) => !isPersistedAppState(hydrate(state), isRecord)).map(
        ({ label }) => label,
      ),
    ).toEqual([])
  })
})

describe('merging a stored document', () => {
  const move = (state: Record<string, unknown>, id: string) => {
    const edited = structuredClone(state) as unknown as PersistedAppState
    edited.workspaces[0]!.nodes.find(node => node.id === id)!.position = { x: 999, y: 999 }
    return edited
  }
  const merge = (latest: unknown, local: unknown, ancestor: unknown) =>
    mergePersistedAppStates(
      forMerge(latest),
      forMerge(local),
      forMerge(ancestor),
      mergeAgentSettings,
    )

  it('keeps the other side untouched when a client only opened the document', () => {
    expect(
      differences(DOCUMENTS, state => {
        const latest = move(state, 'terminal')
        return [durable(merge(latest, hydrate(state), state)), durable(latest)]
      }),
    ).toEqual([])
  })

  it('converges in either order, whichever form each side held', { timeout: 20_000 }, () => {
    expect(
      differences(DOCUMENTS, state => {
        const [first, second] = [move(state, 'terminal'), move(state, 'note')]
        return [
          durable(merge(first, hydrate(second), hydrate(state))),
          durable(merge(hydrate(second), first, state)),
        ]
      }),
    ).toEqual([])
  })
})
