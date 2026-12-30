// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { ClaudeJournalProof } from '../../../src/contexts/agent/application/ClaudeJournalProof'
import type { JournalFact } from '../../../src/contexts/agent/application/ClaudeInvocationJournal'

const fact = (kind: JournalFact['kind'], id: string, at: number): JournalFact => ({
  kind,
  id,
  at,
  received: at,
  key: `${kind}:${id}:${at}`,
})

/** The journal is rebuilt into a proof on every fence read, so its cost must follow its size. */
function readsOfAt(count: number): number {
  let reads = 0
  const facts = [
    fact('start', 'A', 1),
    ...Array.from({ length: count }, (_, n) => fact('activity', 'A', n + 2)),
  ].map(value =>
    Object.defineProperty({ ...value }, 'at', {
      get: () => {
        reads++
        return value.at
      },
    }),
  )
  expect(new ClaudeJournalProof(facts).ambiguous).toBe(false)
  return reads
}

describe('ClaudeJournalProof', () => {
  it('looks for tied facts in time linear in the number of facts', () => {
    expect(readsOfAt(600)).toBeLessThan(readsOfAt(300) * 2.1)
  })

  it.each([
    ['two activities', [fact('activity', 'A', 5), fact('activity', 'B', 5)], true],
    ['a Start and an activity', [fact('start', 'B', 5), fact('activity', 'A', 5)], true],
    ['ties apart in the journal', [5, 6, 7, 5].map(at => fact('activity', 'A', at)), true],
    ['distinct times', [5, 6, 7].map(at => fact('activity', 'A', at)), false],
    ['a tie before the current Start', [5, 5, 9].map(at => fact('start', 'A', at)), false],
    [
      'a tie with file activity',
      [fact('end', 'B', 5), { ...fact('activity', 'A', 5), io: true }],
      false,
    ],
    ['a tie with a completion', [fact('activity', 'A', 5), fact('complete', 'A', 5)], false],
    [
      'a tie a later completion of the same conversation covers',
      [fact('activity', 'A', 5), fact('activity', 'A', 5), fact('complete', 'A', 6)],
      false,
    ],
  ])('reports ambiguity for %s', (_name, facts, ambiguous) => {
    expect(new ClaudeJournalProof([fact('start', 'A', 1), ...facts]).ambiguous).toBe(ambiguous)
  })

  it('does not reorder or grow the facts it is given', () => {
    const facts = [fact('start', 'A', 9), fact('start', 'A', 1), fact('end', 'A', 4)]
    const before = [...facts]
    const proof = new ClaudeJournalProof(facts)
    expect(facts).toEqual(before)
    expect(proof.epoch(fact('activity', 'A', 3))).toBe(facts[1])
    expect(proof.epoch(fact('activity', 'A', 5))).toBeUndefined()
  })
})
