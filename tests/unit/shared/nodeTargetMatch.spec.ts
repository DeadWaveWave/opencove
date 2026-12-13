// @vitest-environment node
/**
 * One reading of a node's state and title for the CLI's filters and the Worker's check of what a
 * write may still change: a node a filter selects is one the Worker writes, and the reverse.
 */
import { describe, expect, it } from 'vitest'
import type { CanvasNodeSummaryDto } from '../../../src/shared/contracts/dto'
import { nodeState as sharedNodeState } from '../../../src/shared/contracts/dto/nodeTargetMatch'
import { filterByState, nodeState } from '../../../src/app/cli/commands/nodeState'
import { filterByTitle } from '../../../src/app/cli/commands/listScope'
import { nodeTargetMismatch } from '../../../src/contexts/workspace/application/nodeControl/nodeTargetExpectations'

const frame = { x: 0, y: 0, width: 100, height: 100 }
const base = { projectId: 'p', spaceId: 's', frame }
const run = (state: 'running' | 'exited' | 'unknown') => ({
  state,
  sessionId: null,
  exitCode: null,
  startedAt: null,
  endedAt: null,
  command: null,
})

const nodes: CanvasNodeSummaryDto[] = [
  {
    ...base,
    id: 't-todo',
    kind: 'task',
    title: 'Fix login',
    data: { kind: 'task', status: 'todo' },
  },
  {
    ...base,
    id: 't-done',
    kind: 'task',
    title: 'fix LOGIN',
    data: { kind: 'task', status: 'done' },
  },
  { ...base, id: 't-ai', kind: 'task', title: 'Ship', data: { kind: 'task', status: 'ai_done' } },
  { ...base, id: 'term-run', kind: 'terminal', title: 'Tests', terminal: run('running') },
  { ...base, id: 'term-exit', kind: 'terminal', title: 'tests', terminal: run('exited') },
  { ...base, id: 'term-unk', kind: 'terminal', title: 'Build', terminal: run('unknown') },
  { ...base, id: 'a-run', kind: 'agent', title: 'Builder', status: 'running' },
  { ...base, id: 'a-stop', kind: 'agent', title: 'Reviewer', status: 'stopped' },
  { ...base, id: 'a-none', kind: 'agent', title: 'Ghost', status: null },
  { ...base, id: 'n-1', kind: 'note', title: 'Draft A' },
  { ...base, id: 'n-2', kind: 'note', title: 'Ärger' },
  { ...base, id: 'n-3', kind: 'note', title: '' },
] as CanvasNodeSummaryDto[]

const STATES = ['todo', 'doing', 'ai_done', 'done', 'running', 'exited', 'unknown', 'stopped']
const TITLE_SETS = [['fix login'], ['TESTS', 'builder'], ['ärger'], ['Draft'], ['draft a', 'Ship']]

const ids = (list: CanvasNodeSummaryDto[]) => list.map(node => node.id)

describe('the CLI filters and the Worker check read nodes the same way', () => {
  it('the CLI reads state with the shared reader', () => {
    expect(nodeState).toBe(sharedNodeState)
  })

  it.each(STATES)('--state %s selects exactly the nodes the Worker keeps writable', state => {
    const selected = ids(filterByState(nodes, state))
    const writable = ids(nodes.filter(node => !nodeTargetMismatch(node, { expectedState: state })))
    expect(writable).toEqual(selected)
  })

  it.each(TITLE_SETS)(
    '--title %j selects exactly the nodes the Worker keeps writable',
    (...titles) => {
      const selected = ids(filterByTitle(nodes, titles))
      const writable = ids(
        nodes.filter(node => !nodeTargetMismatch(node, { expectedTitles: titles })),
      )
      expect(writable).toEqual(selected)
    },
  )

  it('a single --title (a string, as the parser gives it) agrees too', () => {
    expect(ids(filterByTitle(nodes, 'TESTS'))).toEqual(['term-run', 'term-exit'])
    expect(
      ids(nodes.filter(node => !nodeTargetMismatch(node, { expectedTitles: ['TESTS'] }))),
    ).toEqual(['term-run', 'term-exit'])
  })
})
