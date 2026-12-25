import { describe, expect, it } from 'vitest'
import { collectSelectedWindowIds } from '../../../src/contexts/workspace/presentation/renderer/utils/selectedWindows'
import { createSpace } from '../../support/canvasSelectionFixtures'

describe('the windows a selection stands for', () => {
  it('are the selected windows and those in the selected Spaces and their child Spaces, once', () => {
    const spaces = [
      createSpace('parent', null, ['a', 'b']),
      { ...createSpace('child', null, ['c']), parentSpaceId: 'parent' },
      createSpace('other', null, ['d']),
    ]
    const ids = collectSelectedWindowIds(
      { nodeIds: ['loose', 'a'], spaceIds: ['child', 'parent'] },
      spaces,
    )
    expect([...ids].sort()).toEqual(['a', 'b', 'c', 'loose'])
  })
})
