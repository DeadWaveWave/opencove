// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, node, who } from './cliIdentity.helpers'

const agent = (nodeId: string) => ({
  sessionId: `session-${nodeId}`,
  nodeId,
  provider: 'claude-code',
  state: 'working',
  blockedReason: null,
  blockedSummary: null,
  turn: null,
  lastTransitionAt: 10,
  source: 'claude_hook',
  quality: 'authoritative',
  turnOutcome: null,
  lastEndedTurn: null,
})
const canvas = [
  { ...node },
  { ...node, id: 'node-planner', kind: 'agent', title: 'Planner', spawnedBy: null },
  { ...node, id: 'node-mine', kind: 'agent', title: 'Helper', spawnedBy: who.nodeId },
  { ...node, id: 'node-grand', kind: 'agent', title: 'Checker', spawnedBy: 'node-mine' },
  { ...node, id: 'node-theirs', kind: 'agent', title: 'Reviewer', spawnedBy: 'node-planner' },
]

function fixture() {
  const f = identityFixture()
  f.values['agent.list'] = {
    epoch: 'e',
    seq: 5,
    agents: ['node-mine', 'node-grand', 'node-theirs', 'node-planner'].map(agent),
  }
  f.values['node.list'] = { projectId: who.projectId, nodes: canvas }
  const base = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    const found = canvas.find(item => item.id === request?.payload?.nodeId)
    return request?.id === 'node.get' && found
      ? new Response(JSON.stringify({ ok: true, value: { node: found } }))
      : base(url, init)
  }
  return f
}

it('marks the agents the caller started (as bulk dry runs derive it) with createdByYou', async () => {
  const f = fixture()
  expect(await run(['agent', 'list'], f.io)).toBe(0)
  const rows = JSON.parse(f.out()).agents as Array<{ nodeId: string; createdByYou?: boolean }>
  expect(rows.map(row => [row.nodeId, row.createdByYou])).toEqual([
    ['node-mine', true],
    ['node-grand', true],
    ['node-theirs', undefined],
    ['node-planner', undefined],
  ])
})

it('-o table shows BY: you, else the title of the node that started it, else -', async () => {
  const f = fixture()
  expect(await run(['agent', 'list', '-o', 'table'], f.io)).toBe(0)
  const [header, ...lines] = f.out().split('\n')
  const at = header.indexOf('BY')
  expect(at).toBeGreaterThan(-1)
  expect(lines.slice(0, 4).map(line => line.slice(at).split(/\s{2,}/)[0])).toEqual([
    'you',
    'you',
    'Planner',
    '-',
  ])
})
