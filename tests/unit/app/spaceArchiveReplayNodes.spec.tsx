import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { spaceArchiveReplayNodeTypes } from '../../../src/app/renderer/shell/components/SpaceArchiveReplayNodes'

const ArchivedAgent = spaceArchiveReplayNodeTypes.terminalLike

function renderArchivedAgent(status: string | null): string {
  const props = {
    data: { kind: 'agent', title: 'Agent 1', status, labelColor: null, provider: null },
  } as unknown as Parameters<typeof ArchivedAgent>[0]
  render(<ArchivedAgent {...props} />)
  return screen
    .getByTestId('space-archives-window-replay-node')
    .querySelector('.terminal-node__status')!.textContent!
}

describe('archived agent status', () => {
  afterEach(cleanup)

  it.each([
    ['waiting', 'Needs your answer'],
    ['running', 'Working'],
    ['standby', 'Standby'],
    [null, 'Working'],
  ])('labels %s as "%s"', (status, label) => {
    expect(renderArchivedAgent(status)).toBe(label)
  })
})
