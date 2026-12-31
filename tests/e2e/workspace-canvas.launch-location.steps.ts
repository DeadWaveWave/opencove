import { expect, type Page } from '@playwright/test'
import type { GetSessionResult, ListMountsResult } from '../../src/shared/contracts/dto'
import { createMultiMountProjectViaWizard } from './m6.endpoints-mounts.addProjectWizard.steps'
import { findEmptyPanePoint } from './workspace-canvas.pane.helpers'

const ACTIVE_PROJECT = '.workspace-item.workspace-item--active'

/** The project this window shows; the stored `activeWorkspaceId` can be another one. */
async function readShownProjectId(page: Page): Promise<string> {
  const testId = await page.locator(ACTIVE_PROJECT).getAttribute('data-testid')
  return (testId ?? '').replace(/^workspace-item-/, '')
}

/** The windows of a kind outside every Space, as they are stored. */
async function readRootWindows(page: Page, kind: 'agent' | 'terminal') {
  const request = { kind, projectId: await readShownProjectId(page) }
  return await page.evaluate(async wanted => {
    const state = JSON.parse(
      (await window.opencoveApi.persistence.readWorkspaceStateRaw()) ?? '{}',
    ) as {
      workspaces?: Array<{
        id: string
        nodes: Array<{
          id: string
          kind: string
          sessionId: string | null
          lastError?: string | null
          executionDirectory?: string | null
          workerBinding?: { endpointId: string; mountId: string | null } | null
          agent?: { executionDirectory: string } | null
        }>
        spaces: Array<{ nodeIds: string[] }>
      }>
    }
    const project = state.workspaces?.find(item => item.id === wanted.projectId)
    return (project?.nodes ?? [])
      .filter(
        item =>
          item.kind === wanted.kind &&
          !project?.spaces.some(space => space.nodeIds.includes(item.id)),
      )
      .map(node => ({
        id: node.id,
        sessionId: node.sessionId,
        lastError: node.lastError ?? null,
        endpointId: node.workerBinding?.endpointId ?? null,
        directory: node.agent?.executionDirectory ?? node.executionDirectory ?? null,
      }))
  }, request)
}

/** Where a session runs, as the Worker of this computer knows it. */
async function readSession(page: Page, sessionId: string) {
  const { executionContext } = await page.evaluate(
    async id =>
      await window.opencoveApi.controlSurface.invoke<GetSessionResult>({
        kind: 'query',
        id: 'session.get',
        payload: { sessionId: id },
      }),
    sessionId,
  )
  return {
    endpointId: executionContext.endpoint.endpointId,
    directory: executionContext.workingDirectory,
  }
}

/**
 * Reload session of an agent on the root canvas starts it again on its Worker. The same path is
 * approved on this computer first, so an agent started here would run and not only fail.
 */
export async function verifyRootAgentReloadsOnItsWorker(options: {
  window: Page
  endpointId: string
  rootPath: string
}): Promise<void> {
  const { window: page, endpointId, rootPath } = options
  await page.evaluate(
    async path =>
      await window.opencoveApi.controlSurface.invoke({
        kind: 'command',
        id: 'workspace.approveRoot',
        payload: { path },
      }),
    rootPath,
  )
  const before = (await readRootWindows(page, 'agent')).find(agent => agent.sessionId)
  if (!before?.sessionId) {
    throw new Error('The project has no running agent on the root canvas')
  }
  const readReloaded = async () =>
    (await readRootWindows(page, 'agent')).find(agent => agent.id === before.id)
  const runsThere = { endpointId, directory: before.directory }
  expect(await readSession(page, before.sessionId)).toEqual(runsThere)

  await page
    .locator(
      `.react-flow__node[data-id="${before.id}"] [data-testid="terminal-node-reload-session"]`,
    )
    .evaluate(button => (button as HTMLButtonElement).click())

  await expect
    .poll(async () => {
      const agent = await readReloaded()
      return Boolean(agent?.sessionId) && agent?.sessionId !== before.sessionId
    })
    .toBe(true)
  const after = await readReloaded()
  expect(after).toMatchObject({ lastError: null, ...runsThere })
  expect(await readSession(page, after!.sessionId!)).toEqual(runsThere)
}

/**
 * In a project with a local folder the default location decides where the root canvas starts a
 * window: here first, and on the Worker once its location is the default. The window that runs
 * stays where it is.
 */
export async function verifyDefaultLocationOfLocalProject(options: {
  window: Page
  localRootPath: string
  endpointId: string
  remoteRootPath: string
}): Promise<void> {
  const { window: page, localRootPath, endpointId, remoteRootPath } = options
  await createMultiMountProjectViaWizard({
    window: page,
    projectName: 'Local project with a Worker',
    localRootPath,
    remoteEndpointId: endpointId,
    remoteRootPath,
    remoteMountName: 'Worker',
  })
  const pane = page.locator('.workspace-canvas .react-flow__pane')
  const terminals = page.locator('.terminal-node')
  const createTerminal = async (count: number) => {
    await pane.click({ button: 'right', position: await findEmptyPanePoint(pane) })
    await page.locator('[data-testid="workspace-context-new-terminal"]').click()
    await expect(terminals).toHaveCount(count)
  }

  await expect(terminals).toHaveCount(0)
  await createTerminal(1)
  await expect
    .poll(async () => await readRootWindows(page, 'terminal'))
    .toMatchObject([{ endpointId: 'local', directory: localRootPath }])
  const [first] = await readRootWindows(page, 'terminal')

  await page.locator(ACTIVE_PROJECT).click({ button: 'right' })
  await page.locator('[data-testid^="workspace-project-manage-mounts-"]').click()
  await page.locator('[data-testid^="workspace-project-mount-promote-"]').click()
  const projectId = await readShownProjectId(page)
  const readDefault = async () =>
    await page.evaluate(async id => {
      const { mounts } = await window.opencoveApi.controlSurface.invoke<ListMountsResult>({
        kind: 'query',
        id: 'mount.list',
        payload: { projectId: id },
      })
      return mounts[0]?.endpointId
    }, projectId)
  await expect.poll(readDefault).toBe(endpointId)
  await page.locator('[data-testid="workspace-project-mount-close"]').click()

  await createTerminal(2)
  await expect
    .poll(async () => await readRootWindows(page, 'terminal'))
    .toEqual(
      expect.arrayContaining([
        first,
        expect.objectContaining({ endpointId, directory: remoteRootPath }),
      ]),
    )
  await expect(page.locator(`.react-flow__node[data-id="${first.id}"] .xterm`)).toBeVisible()
}
