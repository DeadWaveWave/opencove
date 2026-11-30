import { describe, expect, it } from 'vitest'
import {
  toCanvasNodeDetail,
  toCanvasNodeSummary,
} from '../../../src/contexts/workspace/application/nodeControl/nodeDtos'
import type {
  NodeControlNode,
  NodeControlWorkspace,
} from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'

const workspace = {
  id: 'project',
  name: 'Project',
  path: '/repo',
  worktreesRoot: '',
  pullRequestBaseBranchOptions: [],
  environmentVariables: {},
  spaceArchiveRecords: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  isMinimapVisible: true,
  spaces: [],
  activeSpaceId: null,
  nodes: [],
} satisfies NodeControlWorkspace

const node = (overrides: Partial<NodeControlNode>): NodeControlNode => ({
  id: 'agent',
  sessionId: 'session',
  title: 'Agent',
  position: { x: 0, y: 0 },
  width: 400,
  height: 300,
  kind: 'agent',
  labelColorOverride: null,
  status: 'running',
  startedAt: null,
  endedAt: null,
  exitCode: null,
  lastError: null,
  agent: null,
  task: null,
  scrollback: null,
  ...overrides,
})

describe('node DTO lifecycle fields', () => {
  it('exposes exitCode and endedAt of an ended agent in summaries and details', () => {
    const ended = node({
      status: 'failed',
      exitCode: 3,
      endedAt: '2026-11-29T10:00:00.000Z',
    })
    for (const dto of [
      toCanvasNodeSummary({ node: ended, workspace }),
      toCanvasNodeDetail({ node: ended, workspace }),
    ]) {
      expect(dto).toMatchObject({
        status: 'failed',
        exitCode: 3,
        endedAt: '2026-11-29T10:00:00.000Z',
      })
    }
  })

  it('keeps a zero exit code and omits both fields while they are null', () => {
    expect(
      toCanvasNodeSummary({
        node: node({ status: 'exited', exitCode: 0, endedAt: '2026-11-29T10:00:00.000Z' }),
        workspace,
      }),
    ).toMatchObject({ exitCode: 0 })
    const running = toCanvasNodeSummary({ node: node({}), workspace })
    expect(running).not.toHaveProperty('exitCode')
    expect(running).not.toHaveProperty('endedAt')
  })
})
