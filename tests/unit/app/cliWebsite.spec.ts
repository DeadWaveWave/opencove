// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

const website = {
  id: 'node-website1',
  projectId: project.id,
  spaceId: space.id,
  kind: 'website',
  title: 'Preview',
  data: { kind: 'website', url: 'http://localhost:5173/', pinned: true, sessionMode: 'shared' },
}
const liveView = {
  changed: true,
  revision: 9,
  node: { id: website.id, title: 'Preview', url: 'http://localhost:5173/b' },
  applied: 1,
  warnings: [],
}

function fixture(inside = true) {
  const f = identityFixture(inside)
  f.values['node.list'] = { nodes: [website] }
  f.values['node.get'] = { node: website }
  f.values['website.navigate'] = liveView
  f.values['website.control'] = { ...liveView, changed: false }
  return f
}

it('navigates a website selected by name with the address as the positional argument', async () => {
  const f = fixture()
  expect(
    await run(['website', 'navigate', '--node', 'Preview', 'http://localhost:5173/b'], f.io),
  ).toBe(0)
  expect(f.requests.find(r => r.id === 'website.navigate')?.payload).toEqual({
    nodeId: website.id,
    url: 'http://localhost:5173/b',
  })
  expect(JSON.parse(f.out())).toEqual(liveView)
})

it.each([
  [['website', 'navigate', '--node', 'Preview', '--url', 'https://example.com/']],
  [['website', 'navigate', 'Preview', '--url', 'https://example.com/']],
  [['website', 'navigate', '--url', 'https://example.com/', '--node', 'Preview']],
])('takes the address as --url like node create website: %j', async argv => {
  const f = fixture()
  expect(await run(argv, f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'website.navigate')?.payload).toEqual({
    nodeId: website.id,
    url: 'https://example.com/',
  })
})

it('refuses the address given twice, before sending anything', async () => {
  const f = fixture()
  expect(
    await run(
      ['website', 'navigate', 'Preview', 'https://example.com/a', '--url', 'https://example.com/b'],
      f.io,
    ),
  ).toBe(2)
  // The shared bare-word rule answers: --url filled the url slot, so the word is one too many.
  expect(f.error().message).toContain('"https://example.com/a" is one too many')
  expect(f.error().next).toEqual(['opencove website navigate Preview --url https://example.com/b'])
  expect(f.requests.some(r => r.id.startsWith('website.'))).toBe(false)
})

it('requires the address and the node before sending anything', async () => {
  const f = fixture()
  expect(await run(['website', 'navigate', '--node', 'Preview'], f.io)).toBe(2)
  expect(await run(['website', 'reload'], f.io)).toBe(2)
  expect(f.requests.some(r => r.id.startsWith('website.'))).toBe(false)
})

it.each(['reload', 'back', 'forward', 'stop'])(
  'maps website %s to website.control',
  async action => {
    const f = fixture()
    expect(await run(['website', action, '--node', website.id], f.io)).toBe(0)
    expect(f.requests.find(r => r.id === 'website.control')?.payload).toEqual({
      nodeId: website.id,
      action,
    })
  },
)

it('refuses with exit 5 before any request when the Worker lacks the operation', async () => {
  const f = fixture()
  f.values['system.operations'] = { operations: [{ id: 'node.list' }] }
  expect(await run(['website', 'reload', '--node', website.id], f.io)).toBe(5)
  expect(f.requests.some(r => r.id === 'website.control')).toBe(false)
})

it('lists only website nodes and renders address, pinned and session mode as a table', async () => {
  const f = fixture(false)
  expect(await run(['website', 'list', '--project', 'Project', '-o', 'table'], f.io)).toBe(0)
  expect(f.requests.find(r => r.id === 'node.list')?.payload).toEqual({
    projectId: project.id,
    kind: 'website',
  })
  const [header, row] = f.out().trim().split('\n')
  expect(header).toMatch(/ID\s+TITLE\s+SPACE\s+URL\s+PINNED/i)
  expect(row).toContain('http://localhost:5173/')
  expect(row).toContain('true')
})

it('gets a website node and refuses another kind', async () => {
  const f = fixture()
  expect(await run(['website', 'get', '--node', website.id, '--fields', 'data.url'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({ node: { data: { url: 'http://localhost:5173/' } } })

  const other = fixture()
  other.values['node.get'] = { node: { ...website, kind: 'note', data: { kind: 'note' } } }
  expect(await run(['website', 'get', '--node', website.id], other.io)).toBe(1)
  expect(other.error()).toMatchObject({
    code: 'node.unsupported_operation',
    message: `${JSON.stringify(website.title)} is a note, not a website.`,
    next: [
      `opencove website list --project ${project.id}`,
      `opencove node get --node ${website.id}`,
    ],
  })
})

it('passes on the next command that brings a website no window shows into view', async () => {
  const f = fixture()
  const message = `No OpenCove window is showing website node "${website.id}", so there is no page to reload. Nothing was changed. It loads fresh the next time it is shown.`
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : null
    if (request?.id === 'website.control') {
      f.requests.push(request)
      return new Response(
        JSON.stringify({
          __opencoveControlEnvelope: true,
          ok: false,
          error: {
            code: 'website.no_live_view',
            debugMessage: message,
            details: {
              reason: 'no_live_view',
              next: [`opencove canvas focus node --node ${website.id}`],
            },
          },
        }),
      )
    }
    return original(url, init)
  }
  expect(await run(['website', 'reload', '--node', website.id, '-o', 'json'], f.io)).toBe(1)
  expect(f.error()).toMatchObject({
    code: 'website.no_live_view',
    message,
    next: [`opencove canvas focus node --node ${website.id}`],
  })
})
