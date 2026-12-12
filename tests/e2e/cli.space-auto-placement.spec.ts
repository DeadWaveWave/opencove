import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import { contains, overlaps, readChildSpaceSnapshot } from './workspace-canvas.child-space.helpers'
import { personCli } from './cli.acceptance.helpers'

const projectId = 'cli-placement-project'
const spaceA = 'cli-placement-a'
const spaceB = 'cli-placement-b'
const looseId = 'cli-placement-loose'
const fillerIds = ['fill-1', 'fill-2', 'fill-3', 'fill-4', 'fill-5', 'fill-6']

const note = (id: string, title: string, x: number, y: number) => ({
  id,
  kind: 'note',
  title,
  position: { x, y },
  width: 240,
  height: 180,
  task: { text: `${title} text` },
})

test('terminal run into a full Space grows it away from its neighbours', async () => {
  test.setTimeout(90_000)
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-placement-'))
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
    // A is full: a 3 x 2 grid of notes. B sits 40 units to its right; a loose note 40 below it.
    const fillers = fillerIds.map((id, index) =>
      note(id, `Fill ${index + 1}`, 20 + (index % 3) * 260, 60 + Math.floor(index / 3) * 200),
    )
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      settings: { language: 'en' },
      workspaces: [
        {
          id: projectId,
          name: 'CLI placement',
          path: workspace,
          nodes: [...fillers, note(looseId, 'Loose', 0, 520)],
          spaces: [
            {
              id: spaceA,
              name: 'Work',
              directoryPath: workspace,
              nodeIds: fillerIds,
              rect: { x: 0, y: 0, width: 800, height: 480 },
            },
            {
              id: spaceB,
              name: 'Neighbour',
              directoryPath: workspace,
              nodeIds: [],
              rect: { x: 840, y: 0, width: 600, height: 480 },
            },
          ],
        },
      ],
    })
    await expect(page.getByTestId(`workspace-space-label-${spaceA}`)).toHaveText('Work')
    const before = await readChildSpaceSnapshot(page)
    const command = `node -e "setTimeout(() => {}, 60000)"`
    const terminals: string[] = []
    for (const label of ['First', 'Second', 'Third']) {
      const run = await personCli(profile, [
        'terminal',
        'run',
        command,
        '--space',
        'Work',
        '--project',
        projectId,
        '--title',
        label,
      ])
      const node = run.node as { id: string; spaceId?: string }
      expect(run, `${label}: no fallback warning while room exists`).toMatchObject({
        warnings: [],
      })
      terminals.push(node.id)
      await expect(page.locator(`[data-id="${node.id}"] .terminal-node`)).toBeAttached({
        timeout: 15_000,
      })
      const snapshot = await readChildSpaceSnapshot(page)
      const a = snapshot.spaces[spaceA]
      expect(overlaps(a, snapshot.spaces[spaceB]), `${label}: Work covers Neighbour`).toBe(false)
      expect(overlaps(a, snapshot.nodes[looseId]), `${label}: Work covers Loose`).toBe(false)
      for (const id of [...fillerIds, ...terminals]) {
        expect(contains(a, snapshot.nodes[id]), `${label}: ${id} inside Work`).toBe(true)
      }
    }

    const after = await readChildSpaceSnapshot(page)
    const a = after.spaces[spaceA]
    // A grew, and only on the sides away from B (right) and Loose (below).
    expect(a.width * a.height).toBeGreaterThan(800 * 480)
    expect(a.x + a.width).toBeLessThanOrEqual(before.spaces[spaceB].x)
    expect(a.y + a.height).toBeLessThanOrEqual(before.nodes[looseId].y)
    // Neighbours stay where they were; members do not overlap one another.
    expect(after.spaces[spaceB]).toEqual(before.spaces[spaceB])
    expect(after.nodes[looseId]).toEqual(before.nodes[looseId])
    const members = [...fillerIds, ...terminals]
    for (const [index, id] of members.entries()) {
      for (const other of members.slice(index + 1)) {
        expect(overlaps(after.nodes[id], after.nodes[other]), `${id} overlaps ${other}`).toBe(false)
      }
    }

    // The window shows the same: every terminal is a member window of Work.
    const listed = await personCli(profile, [
      'terminal',
      'list',
      '--space',
      'Work',
      '--project',
      projectId,
    ])
    expect((listed.terminals as Array<{ id: string }>).map(row => row.id).toSorted()).toEqual(
      terminals.toSorted(),
    )
    await page.locator('.react-flow__controls-fitview').click()
    for (const id of terminals) {
      await expect(page.locator(`[data-id="${id}"]`)).toBeInViewport()
    }
    await test.info().attach('cli-auto-placement', {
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
