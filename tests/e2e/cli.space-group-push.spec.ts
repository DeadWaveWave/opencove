import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import {
  contains,
  overlaps,
  readChildSpaceSnapshot,
  type Rect,
} from './workspace-canvas.child-space.helpers'
import { personCli } from './cli.acceptance.helpers'

const projectId = 'cli-group-project'
const noteA = 'cli-group-note-a'
const noteB = 'cli-group-note-b'
const neighbourId = 'cli-group-neighbour'
const memberId = 'cli-group-member'

const note = (id: string, title: string, x: number, y: number) => ({
  id,
  kind: 'note',
  title,
  position: { x, y },
  width: 240,
  height: 180,
  task: { text: `${title} text` },
})

test('space create --move groups two notes and pushes a close sibling Space aside', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-group-'))
  const workspace = join(root, 'project')
  const profile = join(root, 'profile')
  let app: ElectronApplication | undefined
  try {
    await mkdir(workspace)
    const launched = await launchApp({
      userDataDir: profile,
      cleanupUserDataDir: false,
      env: { OPENCOVE_TEST_WORKSPACE: workspace, OPENCOVE_E2E_DISABLE_CRASH_FALLBACK: '1' },
    })
    app = launched.electronApp
    const page = launched.window
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      settings: { language: 'en' },
      workspaces: [
        {
          id: projectId,
          name: 'CLI group',
          path: workspace,
          nodes: [
            note(noteA, 'Alpha', 100, 120),
            note(noteB, 'Beta', 380, 120),
            note(memberId, 'Member', 680, 140),
          ],
          spaces: [
            {
              // 20 units right of Beta: any wrap with padding reaches into it.
              id: neighbourId,
              name: 'Neighbour',
              directoryPath: workspace,
              nodeIds: [memberId],
              rect: { x: 640, y: 80, width: 320, height: 300 },
            },
          ],
        },
      ],
    })
    await expect(page.getByTestId(`workspace-space-label-${neighbourId}`)).toHaveText('Neighbour')
    const before = await readChildSpaceSnapshot(page)
    const args = ['space', 'create', '--name', 'Group', '--project', projectId]
    const moves = ['--move', 'Alpha', '--move', 'Beta']

    const preview = await personCli(profile, [...args, ...moves, '--dry-run'])
    expect(preview).toMatchObject({ dryRun: true, wrappedNodeIds: [noteA, noteB] })
    expect(await readChildSpaceSnapshot(page)).toEqual(before)

    const created = await personCli(profile, [...args, ...moves])
    const groupId = String(created.id)
    expect(created).toMatchObject({
      name: 'Group',
      parentSpaceId: null,
      wrappedNodeIds: [noteA, noteB],
      movedNodeIds: [],
      warnings: [],
    })
    const pushed = created.pushed as Array<{
      id: string
      kind: 'space' | 'node'
      from: { x: number; y: number }
      to: { x: number; y: number }
    }>
    // A pushed Space is listed once; its members travel with it.
    expect(pushed.map(item => [item.kind, item.id])).toEqual([['space', neighbourId]])
    expect(preview.pushed).toEqual(created.pushed)
    expect(preview.rect).toEqual(created.rect)

    // The window shows the new Space around both notes, labelled, and the neighbour moved aside.
    await expect(page.getByTestId(`workspace-space-label-${groupId}`)).toHaveText('Group')
    await expect(page.getByTestId(`workspace-space-region-${groupId}`)).toBeVisible()
    await expect
      .poll(async () => (await readChildSpaceSnapshot(page)).spaces[groupId])
      .toEqual(created.rect)
    const after = await readChildSpaceSnapshot(page)
    const group = after.spaces[groupId]
    expect(contains(group, after.nodes[noteA])).toBe(true)
    expect(contains(group, after.nodes[noteB])).toBe(true)
    // The notes were wrapped where they are.
    expect(after.nodes[noteA]).toEqual(before.nodes[noteA])
    expect(after.nodes[noteB]).toEqual(before.nodes[noteB])
    const neighbour = after.spaces[neighbourId]
    expect(overlaps(group, neighbour)).toBe(false)
    expect(neighbour.x).toBeGreaterThan(before.spaces[neighbourId].x)
    expect(contains(neighbour, after.nodes[memberId])).toBe(true)

    // What the CLI reported as pushed is exactly what moved, from where to where; the members of
    // a pushed Space moved by the same distance.
    const moved = (previous: Record<string, Rect>, next: Record<string, Rect>) =>
      Object.keys(next).filter(
        id => previous[id] && (previous[id].x !== next[id].x || previous[id].y !== next[id].y),
      )
    expect(moved(before.spaces, after.spaces)).toEqual([neighbourId])
    expect(moved(before.nodes, after.nodes)).toEqual([memberId])
    const [push] = pushed
    expect(push.from).toEqual({ x: before.spaces[neighbourId].x, y: before.spaces[neighbourId].y })
    expect(push.to).toEqual({ x: neighbour.x, y: neighbour.y })
    expect(after.nodes[memberId].x - before.nodes[memberId].x).toBe(push.to.x - push.from.x)
    expect(after.nodes[memberId].y - before.nodes[memberId].y).toBe(push.to.y - push.from.y)

    // The canvas DOM agrees: neighbour and group regions do not overlap on screen.
    const screenRect = (id: string) =>
      page.getByTestId(`workspace-space-region-${id}`).evaluate(element => {
        const box = element.getBoundingClientRect()
        return { x: box.x, y: box.y, width: box.width, height: box.height }
      })
    await page.locator('.react-flow__controls-fitview').click()
    await expect(page.getByTestId(`workspace-space-region-${neighbourId}`)).toBeInViewport()
    // Pushed with gap 0, the two boundaries touch: allow one pixel of rounding where they meet.
    const groupOnScreen = await screenRect(groupId)
    const neighbourOnScreen = await screenRect(neighbourId)
    expect(
      groupOnScreen.x + groupOnScreen.width,
      JSON.stringify({ groupOnScreen, neighbourOnScreen }),
    ).toBeLessThanOrEqual(neighbourOnScreen.x + 1)
    await test.info().attach('cli-group-pushes-neighbour', {
      body: await page.screenshot(),
      contentType: 'image/png',
    })
  } finally {
    try {
      await app?.close()
    } finally {
      await removePathWithRetry(root)
    }
  }
})
