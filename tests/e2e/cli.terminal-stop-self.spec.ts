import { expect, test, type ElectronApplication } from '@playwright/test'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp, removePathWithRetry, seedWorkspaceState } from './workspace-canvas.helpers'
import { canvasRuntimeFootprint, jsonOutput, terminalCommand } from './cli.terminal.helpers'
import { createTerminalInSpace } from './cli.space.helpers'
import { personCli } from './cli.acceptance.helpers'

const projectId = 'cli-stop-self-project'
const spaceId = 'cli-stop-self-space'

test('a terminal cannot stop itself by accident and ends with --including-self', async () => {
  test.setTimeout(90_000)
  const root = await mkdtemp(join(tmpdir(), 'opencove-cli-stop-self-'))
  const workspace = join(root, 'project')
  const profile = join(root, 'profile')
  let app: ElectronApplication | undefined
  try {
    await mkdir(workspace)
    const launched = await launchApp({
      userDataDir: profile,
      cleanupUserDataDir: false,
      env: {
        OPENCOVE_TEST_WORKSPACE: workspace,
        OPENCOVE_WORKER_CLIENT: '0',
        OPENCOVE_E2E_DISABLE_CRASH_FALLBACK: '1',
      },
    })
    app = launched.electronApp
    const page = launched.window
    await seedWorkspaceState(page, {
      activeWorkspaceId: projectId,
      workspaces: [
        {
          id: projectId,
          name: 'CLI stop self',
          path: workspace,
          activeSpaceId: spaceId,
          nodes: [],
          spaces: [
            {
              id: spaceId,
              name: 'Main',
              directoryPath: workspace,
              nodeIds: [],
              rect: { x: 0, y: 0, width: 1400, height: 900 },
            },
          ],
        },
      ],
    })
    // A real session grant: the CLI inside this shell is the terminal itself (@self).
    const binding = await createTerminalInSpace(page, spaceId, {
      x: 40,
      y: 60,
      width: 760,
      height: 540,
    })
    const window = page.locator(`[data-id="${binding.nodeId}"]`)

    const refused = (
      await terminalCommand(
        page,
        binding,
        'opencove terminal stop --node @self -o json',
        'STOP_SELF_REFUSED',
      )
    ).replaceAll('\n', '')
    expect(refused).not.toMatch(/\bexit=0\b/)
    expect(refused).toMatch(/\bexit=2\b/)
    expect(refused).toContain('common.invalid_input')
    expect(refused).toContain('including_self_required')
    expect(refused).toContain('Nothing was changed.')
    expect(refused).toContain('--including-self')

    // The refused stop left the shell running: it still takes input and runs the CLI.
    expect(
      jsonOutput(
        await terminalCommand(page, binding, 'opencove node get --node @self --fields id', 'ALIVE'),
      ),
    ).toEqual({ node: { id: binding.nodeId } })
    expect((await canvasRuntimeFootprint(page, projectId)).sessions).toContain(binding.sessionId)
    expect(
      await personCli(profile, ['terminal', 'get', '--node', binding.nodeId, '--fields', 'state']),
    ).toMatchObject({ state: 'running' })

    // With --including-self the shell ends while the command runs, so no end marker can follow.
    const accepted = await page.evaluate(
      async payload =>
        await window.opencoveApi.controlSurface.invoke<{ accepted: boolean }>({
          kind: 'command',
          id: 'session.writeNode',
          payload: {
            ...payload,
            data: 'opencove terminal stop --node @self --including-self\r',
          },
        }),
      binding,
    )
    expect(accepted.accepted).toBe(true)
    await expect
      .poll(
        async () =>
          await personCli(profile, [
            'terminal',
            'get',
            '--node',
            binding.nodeId,
            '--fields',
            'state',
          ]),
        { timeout: 20_000 },
      )
      .toMatchObject({ state: 'exited' })
    // terminal stop keeps the window, with its saved output and the exit line.
    await expect(window).toHaveCount(1)
    await expect(window.locator('.terminal-node')).toBeVisible()
    await expect
      .poll(async () => (await window.locator('.terminal-node__transcript').textContent()) ?? '')
      .toContain('[process exited with code')
    await test.info().attach('cli-terminal-stopped-itself', {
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
