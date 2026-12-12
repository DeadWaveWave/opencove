// @vitest-environment node
import { expect, it, vi } from 'vitest'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { installGrantTargetGuard } from '../../../src/app/main/controlSurface/grantTargetGuard'
import { registerPluginHandlers } from '../../../src/app/main/controlSurface/handlers/pluginHandlers'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import type { PluginInstallationManager } from '../../../src/contexts/plugins/application/PluginInstallationManager'

/** A plugin view belongs to its plugin node: below Operator only in the caller's own project. */

const project = (id: string, nodeId: string) => ({
  id,
  name: id,
  path: `/${id}`,
  worktreesRoot: `/${id}`,
  spaces: [],
  nodes: [{ id: nodeId, kind: 'plugin', title: 'Board', sessionId: null }],
})
const state = {
  formatVersion: 1,
  activeWorkspaceId: 'own',
  settings: {},
  workspaces: [project('own', 'own-plugin'), project('foreign', 'foreign-plugin')],
}
/** Open views: canvas views belong to a node; sidebar and preview views only to a project. */
const VIEWS: Record<string, { nodeId: string | null; projectId: string | null }> = {
  'own-view': { nodeId: 'own-plugin', projectId: 'own' },
  'foreign-view': { nodeId: 'foreign-plugin', projectId: 'foreign' },
  'own-sidebar': { nodeId: null, projectId: 'own' },
  'foreign-sidebar': { nodeId: null, projectId: 'foreign' },
  'loose-sidebar': { nodeId: null, projectId: null },
}

function setup() {
  const closeView = vi.fn(async () => {})
  const setViewTitle = vi.fn()
  const manager = {
    viewTarget: (viewId: string) => VIEWS[viewId] ?? null,
    closeView,
    setViewTitle,
  } as unknown as PluginInstallationManager
  const surface = createControlSurface()
  installGrantTargetGuard(surface, async () => ({
    readAppState: async () => structuredClone(state) as never,
    nodeLineage: { readMany: async () => new Map() },
    observeTerminalRun: () => ({ session: { status: 'absent', exitCode: null }, command: null }),
  }))
  registerPluginHandlers(surface, manager)
  const { grant } = new SessionGrantRegistry(() => true).issue(
    { projectId: 'own', spaceId: null, nodeId: 'own-agent', sessionId: 'own-agent-session' },
    new Date('2026-12-01T00:00:00.000Z'),
  )
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const call = (level: 'collaborator' | 'operator' | 'person', id: string, payload: unknown) =>
    surface.invoke(
      {
        ...base,
        ...(level === 'person'
          ? {}
          : {
              requestAuth: {
                kind: 'session-grant' as const,
                grant,
                control: { level, setting: level, hostsAgent: true },
              },
            }),
      },
      { kind: 'command', id, payload },
    )
  return { call, closeView, setViewTitle }
}

const OPERATIONS = [
  ['plugin.view.close', { viewId: 'foreign-view' }],
  ['plugin.view.setTitle', { viewId: 'foreign-view', title: 'Review' }],
] as const

it.each(OPERATIONS)('%s refuses a view of another project at Collaborator', async (id, payload) => {
  const t = setup()
  expect(await t.call('collaborator', id, payload)).toMatchObject({
    ok: false,
    error: {
      code: 'common.forbidden',
      details: { reason: 'project_mismatch', operationId: id, retryable: false },
    },
  })
  expect(t.closeView).not.toHaveBeenCalled()
  expect(t.setViewTitle).not.toHaveBeenCalled()
})

it.each(OPERATIONS)(
  '%s acts on its own project, and anywhere for Operator and people',
  async (id, payload) => {
    for (const [level, viewId] of [
      ['collaborator', 'own-view'],
      ['operator', 'foreign-view'],
      ['person', 'foreign-view'],
    ] as const) {
      const t = setup()
      expect(await t.call(level, id, { ...payload, viewId }), `${level} ${viewId}`).toMatchObject({
        ok: true,
      })
    }
  },
)

it.each(OPERATIONS)(
  '%s resolves a view without a node to its project: another project or none is refused below Operator',
  async (id, payload) => {
    for (const viewId of ['foreign-sidebar', 'loose-sidebar']) {
      const t = setup()
      expect(await t.call('collaborator', id, { ...payload, viewId }), viewId).toMatchObject({
        ok: false,
        error: {
          code: 'common.forbidden',
          details: { reason: 'project_mismatch', operationId: id },
        },
      })
      expect(t.closeView).not.toHaveBeenCalled()
      expect(t.setViewTitle).not.toHaveBeenCalled()
    }
    for (const [level, viewId] of [
      ['collaborator', 'own-sidebar'],
      ['operator', 'foreign-sidebar'],
      ['operator', 'loose-sidebar'],
      ['person', 'loose-sidebar'],
    ] as const) {
      const t = setup()
      expect(await t.call(level, id, { ...payload, viewId }), `${level} ${viewId}`).toMatchObject({
        ok: true,
      })
    }
  },
)
