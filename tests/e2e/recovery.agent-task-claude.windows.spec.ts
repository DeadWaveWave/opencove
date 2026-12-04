import { getBinding } from './recovery.managed-claude-launch-lifecycle.helpers'
import {
  buildGeometryEvidenceLine,
  readGeometryEvidenceHistory,
  startGeometryEvidenceObserver,
} from './geometry-failure-evidence'
import { readTerminalFitBox } from './terminal-binding-recovery.helpers'
import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs/promises'
import path from 'node:path'
import {
  clearAndSeedWorkspace,
  createTestUserDataDir,
  launchApp,
  removePathWithRetry,
  testWorkspacePath,
} from './workspace-canvas.helpers'

const recoveryEnv = {
  OPENCOVE_TEST_ENABLE_SESSION_STATE_WATCHER: '1',
  OPENCOVE_TEST_AGENT_SESSION_SCENARIO: 'jsonl-stdin-submit-driven-turn',
  // The Main-side resize log lands in the job log, next to the geometry failure record below.
  OPENCOVE_TERMINAL_DIAGNOSTICS: '1',
} as const

async function readWorkspaceStateRaw(window: Page): Promise<unknown | null> {
  const raw = await window.evaluate(async () => {
    return await window.opencoveApi.persistence.readWorkspaceStateRaw()
  })

  if (!raw) {
    return null
  }

  try {
    return JSON.parse(raw) as unknown
  } catch {
    return null
  }
}

async function readTaskLinkedAgentBinding(window: Page): Promise<{
  linkedAgentNodeId: string | null
  resumeSessionId: string | null
  resumeSessionIdVerified: boolean
}> {
  const parsed = (await readWorkspaceStateRaw(window)) as {
    workspaces?: Array<{
      nodes?: Array<{
        id?: string
        kind?: string
        task?: { linkedAgentNodeId?: string | null } | null
        agent?: {
          resumeSessionId?: string | null
          resumeSessionIdVerified?: boolean
        } | null
      }>
    }>
  } | null

  const nodes = parsed?.workspaces?.[0]?.nodes ?? []
  const task = nodes.find(node => node.kind === 'task')
  const linkedAgentNodeId = task?.task?.linkedAgentNodeId ?? null
  const agent = linkedAgentNodeId
    ? nodes.find(node => node.kind === 'agent' && node.id === linkedAgentNodeId)
    : null

  return {
    linkedAgentNodeId,
    resumeSessionId: agent?.agent?.resumeSessionId ?? null,
    resumeSessionIdVerified: agent?.agent?.resumeSessionIdVerified ?? false,
  }
}

async function readFirstAgentGeometry(window: Page) {
  const nodeId = await window.evaluate(() => {
    const agentNode = document.querySelector('.terminal-node')
    return (
      agentNode?.closest('.react-flow__node')?.getAttribute('data-id') ??
      agentNode?.closest('[data-id]')?.getAttribute('data-id') ??
      ''
    )
  })
  // Overflow is measured against the box xterm fits into (the container minus the `.xterm`
  // padding), read from the page, not a constant.
  const fitBox = await window.evaluate(readTerminalFitBox, { nodeId })
  return await window.evaluate(
    async ({ nodeId: id, fitBox: box }) => {
      const agentNode = document.querySelector('.terminal-node')
      if (!(agentNode instanceof HTMLElement) || !box) {
        return {
          terminalSize: null,
          snapshotSize: null,
          horizontalOverflowPx: null,
          verticalOverflowPx: null,
          diagnostics: { agentNodePresent: !!agentNode, fitBoxPresent: !!box },
        }
      }
      const api = window.__opencoveTerminalSelectionTestApi
      const runtimeSessionId = api?.getRuntimeSessionId(id) ?? null
      let snapshotError: string | null = null
      const snapshot =
        typeof runtimeSessionId === 'string' && runtimeSessionId.length > 0
          ? await window.opencoveApi.pty
              .presentationSnapshot({ sessionId: runtimeSessionId })
              .catch((error: unknown) => {
                snapshotError = error instanceof Error ? error.message : String(error)
                return null
              })
          : null

      return {
        terminalSize: box.grid,
        snapshotSize: snapshot ? { cols: snapshot.cols, rows: snapshot.rows } : null,
        horizontalOverflowPx: box.horizontalOverflowPx,
        verticalOverflowPx: box.verticalOverflowPx,
        diagnostics: {
          nodeId: id,
          runtimeSessionId,
          snapshotError,
          snapshotGeometryRevision: snapshot?.geometryRevision ?? null,
          fitBox: box,
          metrics: api?.getRenderMetrics?.(id) ?? null,
          geometryFeedback:
            agentNode.querySelector('[data-testid="terminal-geometry-feedback"]')?.textContent ??
            null,
          // The coordinator's record of the last failed commit (reason, requested size, outcome).
          geometryFailure: api?.getGeometryFailure?.(id) ?? null,
          visibilityState: document.visibilityState,
          hasFocus: document.hasFocus(),
        },
      }
    },
    { nodeId, fitBox },
  )
}

test.describe('Recovery - task Claude agent (Windows)', () => {
  test.skip(process.platform !== 'win32', 'Windows-specific agent recovery regression')

  test('restores task-launched claude-code after restart without terminal overflow', async () => {
    const userDataDir = await createTestUserDataDir()
    const taskDirectory = path.join(
      testWorkspacePath,
      '.opencove',
      'worktrees',
      `claude-recovery-${String(Date.now())}`,
    )

    try {
      await fs.mkdir(taskDirectory, { recursive: true })

      const { electronApp, window } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: false,
        env: recoveryEnv,
      })

      let initialBinding: Awaited<ReturnType<typeof readTaskLinkedAgentBinding>>
      let transcriptPath = ''
      let initialTranscript = ''

      try {
        await clearAndSeedWorkspace(
          window,
          [
            {
              id: 'task-claude-recovery',
              title: 'Claude recovery task',
              position: { x: 120, y: 140 },
              width: 460,
              height: 280,
              kind: 'task',
              task: {
                requirement: 'Verify Claude task agent resume after restart',
                status: 'todo',
                linkedAgentNodeId: null,
                lastRunAt: null,
                autoGeneratedTitle: false,
                createdAt: '2026-03-08T00:00:00.000Z',
                updatedAt: '2026-03-08T00:00:00.000Z',
              },
            },
          ],
          {
            settings: {
              defaultProvider: 'claude-code',
              customModelEnabledByProvider: {
                'claude-code': false,
                codex: false,
                opencode: false,
                gemini: false,
              },
              customModelByProvider: {
                'claude-code': '',
                codex: '',
                opencode: '',
                gemini: '',
              },
              customModelOptionsByProvider: {
                'claude-code': [],
                codex: [],
                opencode: [],
                gemini: [],
              },
            },
            spaces: [
              {
                id: 'space-claude',
                name: 'docs',
                directoryPath: taskDirectory,
                nodeIds: ['task-claude-recovery'],
                rect: null,
              },
            ],
          },
        )

        await expect(window.locator('.task-node')).toHaveCount(1)
        await window.locator('.task-node [data-testid="task-node-run-agent"]').click()
        await expect(window.locator('.terminal-node')).toHaveCount(1)

        await expect
          .poll(async () => {
            const binding = await readTaskLinkedAgentBinding(window)
            return (
              typeof binding.linkedAgentNodeId === 'string' &&
              binding.linkedAgentNodeId.length > 0 &&
              binding.resumeSessionIdVerified === true &&
              typeof binding.resumeSessionId === 'string' &&
              binding.resumeSessionId.length > 0
            )
          })
          .toBe(true)

        initialBinding = await readTaskLinkedAgentBinding(window)
        const terminalNode = window.locator('.terminal-node').first()
        await expect(terminalNode).toContainText('[opencove-test-claude-session] new')
        if (!initialBinding.resumeSessionId) {
          throw new Error('Missing newly assigned Claude session ID.')
        }
        await expect(terminalNode).toContainText(initialBinding.resumeSessionId)
        transcriptPath = path.join(
          userDataDir,
          'home/.claude/projects',
          path.resolve(taskDirectory).replace(/[^A-Za-z0-9]/gu, '-'),
          `${initialBinding.resumeSessionId}.jsonl`,
        )
        initialTranscript = await fs.readFile(transcriptPath, 'utf8')
        expect(initialTranscript).toContain('Ready.')
      } finally {
        await electronApp.close()
      }

      const {
        electronApp: restartedApp,
        window: restartedWindow,
        readProcessOutput,
      } = await launchApp({
        windowMode: 'offscreen',
        userDataDir,
        cleanupUserDataDir: true,
        env: recoveryEnv,
      })

      try {
        // Records every failure and notice change from the first moment the window exists.
        await startGeometryEvidenceObserver(restartedWindow)
        const terminalNode = restartedWindow.locator('.terminal-node').first()
        await expect(restartedWindow.locator('.task-node')).toHaveCount(1, { timeout: 30_000 })
        await expect(restartedWindow.locator('.terminal-node')).toHaveCount(1, { timeout: 30_000 })
        await expect(terminalNode).toContainText('[opencove-test-agent] claude-code resume', {
          timeout: 20_000,
        })
        await expect(terminalNode).toContainText('[opencove-test-claude-session] resume')
        await expect(terminalNode).toContainText(initialBinding.resumeSessionId!)
        expect(
          (await getBinding(restartedWindow, initialBinding.linkedAgentNodeId!)).tuple,
        ).toEqual({
          resumeSessionId: initialBinding.resumeSessionId,
          resumeSessionIdVerified: true,
        })
        expect(await fs.readFile(transcriptPath, 'utf8')).toBe(initialTranscript)
        expect(await fs.readdir(path.dirname(transcriptPath))).toEqual([
          `${initialBinding.resumeSessionId}.jsonl`,
        ])

        await expect
          .poll(async () => {
            const binding = await readTaskLinkedAgentBinding(restartedWindow)
            return (
              binding.linkedAgentNodeId === initialBinding.linkedAgentNodeId &&
              binding.resumeSessionId === initialBinding.resumeSessionId &&
              binding.resumeSessionIdVerified === initialBinding.resumeSessionIdVerified
            )
          })
          .toBe(true)

        // One line per run in the job log: a green CI job uploads no report or attachment.
        const printGeometryEvidence = async (): Promise<void> => {
          const line = buildGeometryEvidenceLine({
            history: await readGeometryEvidenceHistory(restartedWindow),
            mainOutput: readProcessOutput(),
          })
          process.stdout.write(`${line}\n`)
        }
        let lastGeometry: Awaited<ReturnType<typeof readFirstAgentGeometry>> | null = null
        try {
          await expect
            .poll(async () => {
              const geometry = await readFirstAgentGeometry(restartedWindow)
              lastGeometry = geometry
              return (
                geometry.terminalSize !== null &&
                geometry.snapshotSize !== null &&
                geometry.terminalSize.cols === geometry.snapshotSize.cols &&
                geometry.terminalSize.rows === geometry.snapshotSize.rows &&
                (geometry.horizontalOverflowPx ?? Number.POSITIVE_INFINITY) <= 2 &&
                (geometry.verticalOverflowPx ?? Number.POSITIVE_INFINITY) <= 2
              )
            })
            .toBe(true)
          // A failed commit is not a failure of this case: overflow decides. It is recorded so a
          // green run still shows when the notice appeared (root cause tracked separately).
          const geometryFailure = (
            lastGeometry as { diagnostics?: { geometryFailure?: unknown } } | null
          )?.diagnostics?.geometryFailure
          if (geometryFailure) {
            test.info().annotations.push({
              type: 'terminal-geometry-commit-failed',
              description: JSON.stringify(geometryFailure),
            })
          }
          await printGeometryEvidence()
        } catch (cause) {
          await printGeometryEvidence()
          // Preserve the failed poll's sample; a later read could hide the race.
          throw new Error(`Restored Claude terminal geometry: ${JSON.stringify(lastGeometry)}`, {
            cause,
          })
        }
      } finally {
        await restartedApp.close()
      }
    } finally {
      await removePathWithRetry(userDataDir)
      // Windows can release a process's working-directory handle after Electron exits.
      // Retry transient locks, but still fail if cleanup cannot complete within the bound.
      await fs.rm(taskDirectory, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 100,
      })
    }
  })
})
