// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { fenceMountUriOrThrow } from '@app/main/controlSurface/handlers/filesystemMountSupport'
import { createControlSurface } from '@app/main/controlSurface/controlSurface'
import type { ControlSurfaceContext } from '@app/main/controlSurface/types'
import { registerControlSurfaceIpcHandlers } from '@app/main/ipc/registerControlSurfaceIpcHandlers'
import { invokeIpc } from '@app/preload/ipcInvoke'
import { createRendererBridge } from '@app/preload/rendererBridge'
import { createDesktopOpenCoveApi } from '@app/renderer/bootstrap/installDesktopOpenCoveApi'
import { toAppErrorDescriptor, createAppError } from '@shared/errors/appError'
import { statTerminalLink } from '@contexts/workspace/presentation/renderer/utils/terminalLinkApi'

const harness = vi.hoisted(() => ({ handlers: new Map<string, (...args: unknown[]) => unknown>() }))
vi.mock('electron', () => ({
  app: { getPath: () => '/unused' },
  ipcMain: {
    handle: (channel: string, handler: (...args: unknown[]) => unknown) =>
      harness.handlers.set(channel, handler),
    removeHandler: (channel: string) => harness.handlers.delete(channel),
  },
  ipcRenderer: {
    invoke: (channel: string, payload: unknown) =>
      harness.handlers.get(channel)!({ sender: { id: 1 } }, payload),
  },
}))
afterEach(() => {
  vi.unstubAllGlobals()
  harness.handlers.clear()
})

it.each(['file:///other/a.ts', 'file://other-host/repo/a.ts'])(
  'preserves outside_mount for %s through the control envelope, HTTP JSON, IPC and renderer bridge',
  async uri => {
    const surface = createControlSurface()
    surface.register('filesystem.statInMount', {
      kind: 'query',
      defaultErrorCode: 'filesystem.stat_failed',
      validate: value => value,
      handle: async () =>
        await fenceMountUriOrThrow({
          topology: { checkMountCanonicalRoot: async () => null } as never,
          target: { rootPath: '/repo', rootUri: 'file:///repo' } as never,
          uri,
          label: 'filesystem.statInMount uri',
        }),
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const result = await surface.invoke({} as ControlSurfaceContext, {
          kind: 'query',
          id: 'filesystem.statInMount',
        })
        expect(result).toMatchObject({
          ok: false,
          error: { code: 'common.invalid_input', params: { reason: 'outside_mount' } },
        })
        return new Response(JSON.stringify(result))
      }),
    )
    const disposable = registerControlSurfaceIpcHandlers({
      endpointResolver: async () => ({ hostname: 'worker.test', port: 1234, token: 'test' }),
    })
    window.opencoveApi = createDesktopOpenCoveApi(
      createRendererBridge({
        controlSurface: {
          invoke: (request: unknown) => invokeIpc('control-surface:invoke', request),
        },
      } as never),
    )
    try {
      const error = await window.opencoveApi.controlSurface
        .invoke({ kind: 'query', id: 'filesystem.statInMount' })
        .catch(caught => caught)
      expect(toAppErrorDescriptor(error).params).toEqual({ reason: 'outside_mount' })
      expect(await statTerminalLink({ uri, mountId: 'source' })).toEqual({
        reason: 'outside_mount',
      })
    } finally {
      disposable.dispose()
    }
  },
)

it.each([
  ['common.approved_path_required', undefined, 'not_approved'],
  ['filesystem.stat_failed', 'forbidden', 'forbidden'],
] as const)('distinguishes %s / %s from OS permissions', async (code, reason, expected) => {
  window.opencoveApi = {
    filesystem: {
      stat: async () => {
        throw createAppError(code, { params: reason ? { reason } : undefined })
      },
    },
  } as never
  expect(await statTerminalLink({ uri: 'file:///other/a.ts', endpointId: 'local' })).toEqual({
    reason: expected,
  })
})
