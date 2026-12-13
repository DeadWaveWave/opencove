// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, who } from './cliIdentity.helpers'

const frame = { x: 0, y: 0, width: 200, height: 100 }
const base = { projectId: who.projectId, spaceId: who.spaceId, frame }
const sources: Record<string, Record<string, unknown>> = {
  'note-123': {
    ...base,
    id: 'note-123',
    kind: 'note',
    title: 'Meeting notes',
    labelColor: 'green',
    data: { kind: 'note', text: 'Agenda\nReview the release' },
  },
  'task-123': {
    ...base,
    id: 'task-123',
    kind: 'task',
    title: 'Fix login',
    data: {
      kind: 'task',
      requirement: 'Check the token refresh',
      status: 'doing',
      priority: 'high',
      tags: ['auth'],
      linkedAgentNodeId: 'agent-123',
      agentSessions: [{ id: 's' }],
    },
  },
  'web-123': {
    ...base,
    id: 'web-123',
    kind: 'website',
    title: 'Docs',
    data: {
      kind: 'website',
      url: 'https://example.com/',
      pinned: true,
      sessionMode: 'profile',
      profileId: 'profile-work',
    },
  },
  'doc-123': {
    ...base,
    id: 'doc-123',
    kind: 'document',
    title: 'README.md',
    data: { kind: 'document', path: '/repo/README.md', uri: 'file:///repo/README.md' },
  },
  'term-123': {
    ...base,
    id: 'term-123',
    kind: 'terminal',
    title: 'Tests',
    terminal: { state: 'exited', command: 'pnpm test', exitCode: 0 },
    data: { kind: 'terminal' },
  },
  'agent-123': {
    ...base,
    id: 'agent-123',
    kind: 'agent',
    title: 'Reviewer',
    data: { kind: 'agent' },
  },
  'image-123': { ...base, id: 'image-123', kind: 'image', title: 'Logo', data: { kind: 'image' } },
}

function fixture() {
  const f = identityFixture()
  f.values['node.list'] = { nodes: Object.values(sources) }
  f.values['node.create'] = { revision: 4, node: { ...base, id: 'copy-456', kind: 'note' } }
  f.values['node.update'] = { revision: 5, node: { id: 'copy-456' } }
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    const source = sources[request?.payload?.nodeId as string]
    if (request?.id === 'node.get' && source) {
      await original(url, init)
      return new Response(JSON.stringify({ ok: true, value: { node: source } }))
    }
    return original(url, init)
  }
  return f
}
const sent = (f: ReturnType<typeof fixture>, id: string) =>
  f.requests.filter(r => r.id === id).map(r => r.payload)

it('copies a note next to its source with its text, title and label color', async () => {
  const f = fixture()
  expect(await run(['node', 'copy', 'note-123'], f.io)).toBe(0)
  expect(sent(f, 'node.create')).toEqual([
    expect.objectContaining({
      kind: 'note',
      title: 'Meeting notes',
      projectId: who.projectId,
      near: { nodeId: 'note-123', target: 'reference-container' },
      data: { text: 'Agenda\nReview the release' },
    }),
  ])
  expect(sent(f, 'node.create')[0]).not.toHaveProperty('space')
  expect(sent(f, 'node.update')).toEqual([
    { kind: 'note', nodeId: 'copy-456', labelColorOverride: 'green' },
  ])
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    node: { id: 'copy-456' },
    copiedFrom: { id: 'note-123', title: 'Meeting notes' },
  })
})

it('copies a task as todo without its agent or sessions, renamed with --title', async () => {
  const f = fixture()
  expect(await run(['node', 'copy', 'task-123', '--title', 'Fix login again'], f.io)).toBe(0)
  const [input] = sent(f, 'node.create')
  expect(input).toMatchObject({ kind: 'task', title: 'Fix login again' })
  expect(input.data).toEqual({
    requirement: 'Check the token refresh',
    priority: 'high',
    tags: ['auth'],
  })
  expect(sent(f, 'node.update')).toEqual([])
})

it('copies a website with its address, pin, session mode and profile', async () => {
  const f = fixture()
  expect(await run(['node', 'copy', 'web-123'], f.io)).toBe(0)
  expect(sent(f, 'node.create')[0]).toMatchObject({
    kind: 'website',
    title: 'Docs',
    data: {
      url: 'https://example.com/',
      pinned: true,
      sessionMode: 'profile',
      profileId: 'profile-work',
    },
  })
})

it('copies an unpinned incognito website without a profile', async () => {
  const f = fixture()
  const source = sources['web-123']
  sources['web-123'] = {
    ...source,
    data: {
      kind: 'website',
      url: 'https://example.com/',
      pinned: false,
      sessionMode: 'incognito',
      profileId: null,
    },
  }
  try {
    expect(await run(['node', 'copy', 'web-123'], f.io)).toBe(0)
  } finally {
    sources['web-123'] = source
  }
  const [input] = sent(f, 'node.create')
  expect(input.data).toMatchObject({ pinned: false, sessionMode: 'incognito' })
  expect(input.data).not.toHaveProperty('profileId', 'profile-work')
})

it('the result shows the copy with its color and the revision of the color write', async () => {
  const f = fixture()
  f.values['node.update'] = {
    revision: 5,
    node: { ...base, id: 'copy-456', kind: 'note', labelColor: 'green' },
  }
  expect(await run(['node', 'copy', 'note-123'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    revision: 5,
    node: { id: 'copy-456', labelColor: 'green' },
    copiedFrom: { id: 'note-123', title: 'Meeting notes' },
  })
})

it('copies a document window by its path', async () => {
  const f = fixture()
  expect(await run(['node', 'copy', 'doc-123'], f.io)).toBe(0)
  expect(sent(f, 'node.create')[0]).toMatchObject({
    kind: 'document',
    title: 'README.md',
    data: { path: '/repo/README.md' },
  })
})

it('--to places the copy in that Space automatically; --root-canvas next to the source', async () => {
  const space = fixture()
  expect(await run(['node', 'copy', 'note-123', '--to', who.spaceId], space.io)).toBe(0)
  const [input] = sent(space, 'node.create')
  expect(input.space).toEqual({ kind: 'spaceId', spaceId: who.spaceId })
  expect(input).not.toHaveProperty('near')
  const root = fixture()
  expect(await run(['node', 'copy', 'note-123', '--root-canvas'], root.io)).toBe(0)
  expect(sent(root, 'node.create')[0]).toMatchObject({
    projectId: who.projectId,
    near: { nodeId: 'note-123', target: 'root-canvas' },
  })
})

it('--dry-run reports the copy and writes nothing', async () => {
  const f = fixture()
  expect(await run(['node', 'copy', 'note-123', '--dry-run'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toEqual({
    dryRun: true,
    changed: true,
    // node.create takes no dry run: the result does not claim the Worker's checks passed.
    workerChecked: false,
    node: { kind: 'note', title: 'Meeting notes', data: { text: 'Agenda\nReview the release' } },
    copiedFrom: { id: 'note-123', title: 'Meeting notes' },
  })
  expect(f.err()).toBe(
    'Dry run: would copy note "Meeting notes"; the Worker did not check the copy, so access, the destination and placement are checked by the real run. Nothing was changed.\n',
  )
  expect(sent(f, 'node.create')).toEqual([])
  expect(sent(f, 'node.update')).toEqual([])
})

it('--dry-run names an untitled source by its kind, never as null', async () => {
  const f = fixture()
  const titled = sources['note-123']
  sources['note-123'] = { ...titled, title: null }
  try {
    expect(await run(['node', 'copy', 'note-123', '--dry-run'], f.io)).toBe(0)
  } finally {
    sources['note-123'] = titled
  }
  expect(f.err()).toBe(
    'Dry run: would copy an untitled note; the Worker did not check the copy, so access, the destination and placement are checked by the real run. Nothing was changed.\n',
  )
})

it.each([
  [
    'term-123',
    /terminal window is not copied/,
    ["opencove terminal run 'pnpm test' --near term-123"],
  ],
  ['agent-123', /conversation stays with it/, undefined],
  ['image-123', /image window is not copied/, undefined],
])('refuses to copy %s and changes nothing', async (id, message, next) => {
  const f = fixture()
  expect(await run(['node', 'copy', id], f.io)).toBe(2)
  const error = f.error()
  expect(error.code).toBe('node.unsupported_operation')
  expect(error.message).toMatch(message)
  expect(error.message).toContain('Nothing was changed.')
  expect(error.next).toEqual(next)
  expect(sent(f, 'node.create')).toEqual([])
})

it('a failed label color after the copy exists keeps the copy and warns (no second copy on retry)', async () => {
  const f = fixture()
  const original = f.io.fetch
  f.io.fetch = async (url, init) => {
    const request = init?.body ? JSON.parse(String(init.body)) : undefined
    if (request?.id === 'node.update') {
      return new Response(
        JSON.stringify({
          ok: false,
          error: { code: 'node.not_found', message: 'Node not found.' },
        }),
      )
    }
    return original(url, init)
  }
  expect(await run(['node', 'copy', 'note-123'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).toMatchObject({
    changed: true,
    node: { id: 'copy-456' },
    copiedFrom: { id: 'note-123', title: 'Meeting notes' },
    revision: 4,
    warnings: ['label_color_not_copied'],
  })
  expect(JSON.parse(f.out()).node).not.toHaveProperty('labelColor')
  expect(sent(f, 'node.create')).toHaveLength(1)
})
