// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who } from './cliIdentity.helpers'

function fixture(deliveredClientCount: number) {
  const f = identityFixture()
  let err = ''
  f.io.stderr.write = text => void (err += text)
  f.values['canvas.focus'] = {
    projectId: who.projectId,
    target: { kind: 'node', nodeId: who.nodeId },
    delivered: deliveredClientCount > 0,
    deliveredClientCount,
  }
  return { ...f, err: () => err }
}

it('warns when no OpenCove window shows the project, in the result and on stderr', async () => {
  const f = fixture(0)
  expect(await run(['canvas', 'focus', 'node', '--node', who.nodeId], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    delivered: false,
    deliveredClientCount: 0,
    warnings: [
      {
        code: 'no_window',
        message: 'No OpenCove window shows this project; nothing was focused.',
      },
    ],
  })
  expect(f.err()).toBe('Notice: No OpenCove window shows this project; nothing was focused.\n')
})

it('a focus a window received carries no warning', async () => {
  const f = fixture(1)
  expect(await run(['canvas', 'focus', 'node', '--node', who.nodeId], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({ delivered: true, warnings: [] })
  expect(f.err()).toBe('')
})

function named() {
  const f = fixture(1)
  f.values['node.list'] = {
    projectId: who.projectId,
    nodes: [
      { id: 'node-progress', kind: 'note', title: 'Progress', spaceId: who.spaceId },
      { id: 'node-docs-a', kind: 'website', title: 'Docs', spaceId: who.spaceId },
      { id: 'node-review', kind: 'note', title: 'Review notes', spaceId: null },
    ],
  }
  f.values['space.list'] = {
    projectId: who.projectId,
    spaces: [
      { id: 'space-review', name: 'Review', directoryPath: '' },
      { id: 'space-docs', name: 'Docs', directoryPath: '' },
    ],
  }
  return f
}
const stderrError = (f: ReturnType<typeof fixture>) =>
  JSON.parse(f.err().trim().split('\n').at(-1)!).error
const focused = (f: ReturnType<typeof fixture>) =>
  f.requests.filter(r => r.id === 'canvas.focus').map(r => r.payload)

it('canvas focus <name> without the kind word focuses the one node or Space of that name', async () => {
  const f = named()
  expect(await run(['canvas', 'focus', 'Review'], f.io)).toBe(0)
  expect(focused(f)).toEqual([
    { target: { kind: 'space', locator: { kind: 'spaceId', spaceId: 'space-review' } } },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    delivered: true,
    target: { kind: 'space', id: 'space-review', name: 'Review' },
  })
  const node = named()
  expect(await run(['canvas', 'focus', 'Progress'], node.io)).toBe(0)
  expect(focused(node)).toEqual([{ target: { kind: 'node', nodeId: 'node-progress' } }])
  expect(JSON.parse(node.out()).target).toMatchObject({
    kind: 'node',
    id: 'node-progress',
    name: 'Progress',
  })
})

it('a name both a node and a Space carry exits 6 with one focus command per candidate', async () => {
  const f = named()
  expect(await run(['canvas', 'focus', 'Docs'], f.io)).toBe(6)
  const error = stderrError(f)
  expect(error.candidates).toEqual([
    { id: 'node-docs-a', kind: 'website', title: 'Docs' },
    { id: 'space-docs', kind: 'space', name: 'Docs' },
  ])
  expect(error.next).toEqual([
    'opencove canvas focus node node-docs-a',
    'opencove canvas focus space --space space-docs',
  ])
  expect(focused(f)).toEqual([])
})

it('a name nothing carries is not found over both kinds and focuses nothing', async () => {
  const f = named()
  expect(await run(['canvas', 'focus', 'Progres'], f.io)).toBe(1)
  const error = stderrError(f)
  expect(error.code).toBe('node.not_found')
  expect(error.message).toBe(
    'No node or Space named "Progres" in project "Project". Nothing was focused.',
  )
  expect(error.candidates).toEqual([{ id: 'node-progress', kind: 'note', title: 'Progress' }])
  expect(error.next).toEqual(['opencove canvas focus node node-progress', 'opencove tree'])
  expect(focused(f)).toEqual([])
})
