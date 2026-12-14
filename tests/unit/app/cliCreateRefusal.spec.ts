// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CliError } from '../../../src/app/cli/core/errors'
import { withRefusedCreateNext } from '../../../src/app/cli/core/createRefusal'

const refusal = (reason: string, code = 'layout.would_overlap') =>
  new CliError(code, 1, 'Refused. Nothing was created.', undefined, {
    reason,
    space: { id: 'space-review', name: 'Review' },
    container: null,
  })

describe('a refused create is offered again in the caller’s own words', () => {
  it.each([
    {
      argv: ['node', 'create', 'note', '--title', 'Plan', '--x', '40', '--y', '40'],
      reason: 'sibling_space_overlap',
      next: [
        'opencove node create note --title Plan',
        'opencove node create note --title Plan --x 40 --y 40 --allow-overlap',
      ],
    },
    {
      // No container named: the Space the coordinates pointed into is offered too.
      argv: ['node', 'create', 'note', '--title', 'Plan', '--x=40', '--y', '40'],
      reason: 'inside_other_space',
      next: [
        'opencove node create note --title Plan',
        'opencove node create note --title Plan --space space-review',
      ],
    },
    {
      argv: ['node', 'create', 'note', '--title', 'Plan', '--root-canvas', '--x', '40', '--y', '4'],
      reason: 'inside_other_space',
      // Membership by coordinates is never waived: no --allow-overlap offer.
      next: ['opencove node create note --title Plan --root-canvas'],
    },
    {
      argv: ['node', 'create', 'note', '--title', 'My plan', '--x', '40', '--allow-overlap'],
      reason: 'would_overlap',
      next: ["opencove node create note --title 'My plan' --allow-overlap"],
    },
  ])('$reason: $argv', ({ argv, reason, next }) => {
    const error = withRefusedCreateNext(refusal(reason), argv)
    expect(error.next).toEqual(next)
    expect(error.hint).toBe('The first next command places it automatically.')
    expect(error.message).toBe('Refused. Nothing was created.')
  })

  it('leaves other errors and creates without coordinates alone', () => {
    const plain = refusal('sibling_space_overlap')
    expect(withRefusedCreateNext(plain, ['node', 'create', 'note', '--title', 'P'])).toBe(plain)
    const other = new CliError('node.not_found', 1, 'No node.')
    expect(withRefusedCreateNext(other, ['node', 'create', 'note', '--x', '1'])).toBe(other)
  })
})
