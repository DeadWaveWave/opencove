import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import { contains, overlaps, readChildSpaceSnapshot } from './workspace-canvas.child-space.helpers'
import { runPersonCli } from './cli.acceptance.helpers'

const projectId = 'cli-grow-project'
const spaceA = 'cli-grow-a'
const spaceB = 'cli-grow-b'
const memberId = 'cli-grow-member'

test('space update --grow grows the free sides and stops short of the neighbour', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-grow-'))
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
          name: 'CLI grow',
          path: workspace,
          nodes: [
            {
              id: memberId,
              kind: 'note',
              title: 'Plan',
              position: { x: 100, y: 100 },
              width: 240,
              height: 180,
              task: { text: 'Plan text' },
            },
          ],
          spaces: [
            {
              id: spaceA,
              name: 'Work',
              directoryPath: workspace,
              nodeIds: [memberId],
              rect: { x: 0, y: 0, width: 600, height: 400 },
            },
            {
              // 100 units to the right of Work.
              id: spaceB,
              name: 'Neighbour',
              directoryPath: workspace,
              nodeIds: [],
              rect: { x: 700, y: 0, width: 400, height: 400 },
            },
          ],
        },
      ],
    })
    const regionA = page.getByTestId(`workspace-space-region-${spaceA}`)
    await expect(page.getByTestId(`workspace-space-label-${spaceA}`)).toHaveText('Work')
    const before = await readChildSpaceSnapshot(page)
    const screenWidthBefore = await regionA.evaluate(
      element => element.getBoundingClientRect().width,
    )

    const run = await runPersonCli(profile, [
      'space',
      'update',
      '--space',
      'Work',
      '--project',
      projectId,
      '--grow',
      '200',
    ])
    expect(run.exitCode, run.stderr).toBe(0)
    const result = JSON.parse(run.stdout) as Record<string, unknown>
    // Right stops 24 units (the Space padding) short of Neighbour: 100 - 24 = 76.
    expect(result).toMatchObject({
      changed: true,
      id: spaceA,
      from: { x: 0, y: 0, width: 600, height: 400 },
      grown: { left: 200, top: 200, right: 76, bottom: 200 },
      limitedBy: [
        {
          side: 'right',
          wanted: 200,
          got: 76,
          by: { kind: 'space', id: spaceB, name: 'Neighbour', distance: 100 },
        },
      ],
      movedNodeIds: [],
    })
    expect(result.warnings).toContain('grow_limited')
    const expected = { x: -200, y: -200, width: 876, height: 800 }
    expect(result.rect).toEqual(expected)
    expect(run.stderr).toContain(
      'Notice: grew left 200, top 200, bottom 200; right 76 of 200 (Space "Neighbour" is 100 away).',
    )

    // The window shows the grown boundary at once; nothing else moved.
    await expect
      .poll(async () => (await readChildSpaceSnapshot(page)).spaces[spaceA])
      .toEqual(expected)
    const after = await readChildSpaceSnapshot(page)
    expect(after.spaces[spaceB]).toEqual(before.spaces[spaceB])
    expect(after.nodes).toEqual(before.nodes)
    expect(overlaps(after.spaces[spaceA], after.spaces[spaceB])).toBe(false)
    expect(contains(after.spaces[spaceA], after.nodes[memberId])).toBe(true)
    await expect
      .poll(async () => await regionA.evaluate(element => element.getBoundingClientRect().width))
      .toBeGreaterThan(screenWidthBefore)
    // Both regions share the canvas transform, so their client rectangles compare on screen.
    const [aOnScreen, bOnScreen] = await Promise.all(
      [spaceA, spaceB].map(id =>
        page.getByTestId(`workspace-space-region-${id}`).evaluate(element => {
          const box = element.getBoundingClientRect()
          return { x: box.x, y: box.y, width: box.width, height: box.height }
        }),
      ),
    )
    expect(overlaps(aOnScreen, bOnScreen), JSON.stringify({ aOnScreen, bOnScreen })).toBe(false)
    await test.info().attach('cli-space-grow', {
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
