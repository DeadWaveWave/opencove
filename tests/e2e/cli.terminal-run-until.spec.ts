import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import { personCli } from './cli.acceptance.helpers'

const projectId = 'cli-until-project'
const spaceId = 'cli-until-space'

test('terminal run --until output returns on the line while the window keeps running', async () => {
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-until-'))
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
          name: 'CLI until',
          path: workspace,
          activeSpaceId: spaceId,
          nodes: [],
          spaces: [
            {
              id: spaceId,
              name: 'Server',
              directoryPath: workspace,
              nodeIds: [],
              rect: { x: 0, y: 0, width: 1400, height: 900 },
            },
          ],
        },
      ],
    })
    await expect(page.getByTestId(`workspace-space-label-${spaceId}`)).toHaveText('Server')

    // The marker is assembled at run time, so the command text itself can never match.
    const started = Date.now()
    const run = await personCli(profile, [
      'terminal',
      'run',
      `node -e "console.log('Listening' + ' on 4000'); setTimeout(() => {}, 60000)"`,
      '--space',
      spaceId,
      '--title',
      'Dev server',
      '--until',
      'output:Listening on \\d+',
      '--timeout',
      '30s',
    ])
    expect(Date.now() - started).toBeLessThan(30_000)
    const node = run.node as { id: string }
    expect(run).toMatchObject({
      state: 'running',
      matched: expect.stringContaining('Listening on 4000'),
    })
    expect(run.exitCode ?? null).toBeNull()

    // The window shows the same line, and the process is still running afterwards.
    const window = page.locator(`[data-id="${node.id}"]`)
    await expect(window.locator('.terminal-node')).toBeVisible({ timeout: 15_000 })
    await expect
      .poll(async () => (await window.locator('.terminal-node__transcript').textContent()) ?? '', {
        timeout: 15_000,
      })
      .toContain('Listening on 4000')
    await expect(window.locator('[data-testid="terminal-node-title-display"]')).toHaveText(
      'Dev server',
    )
    expect(
      await personCli(profile, ['terminal', 'get', '--node', node.id, '--fields', 'state']),
    ).toMatchObject({ state: 'running' })
    const transcript = (await window.locator('.terminal-node__transcript').textContent()) ?? ''
    expect(transcript).not.toContain('[process exited')

    const stopped = await personCli(profile, ['terminal', 'stop', '--node', node.id])
    expect(stopped).toMatchObject({ changed: true, state: 'exited' })
    await expect
      .poll(async () => (await window.locator('.terminal-node__transcript').textContent()) ?? '')
      .toContain('[process exited')
    await expect(window).toHaveCount(1)
  } finally {
    try {
      await app?.close()
    } finally {
      await removePathWithRetry(root)
    }
  }
})
