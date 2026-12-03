import { describe, expect, it } from 'vitest'
import { getAppErrorDebugMessage, OpenCoveAppError } from '../../../src/shared/errors/appError'

describe('workspace path opener validation', () => {
  it('accepts the supported opener ids and absolute path formats', async () => {
    const { normalizeOpenWorkspacePathPayload } =
      await import('../../../src/contexts/workspace/presentation/main-ipc/validate')

    expect(
      normalizeOpenWorkspacePathPayload({
        path: '/tmp/cove-approved-workspace/project',
        openerId: 'android-studio',
      }),
    ).toEqual({
      path: '/tmp/cove-approved-workspace/project',
      openerId: 'android-studio',
    })

    expect(
      normalizeOpenWorkspacePathPayload({
        path: 'C:\\Users\\deadwave\\project',
        openerId: 'terminal',
      }),
    ).toEqual({
      path: 'C:\\Users\\deadwave\\project',
      openerId: 'terminal',
    })

    expect(
      normalizeOpenWorkspacePathPayload({
        path: '/tmp/cove-approved-workspace/project',
        openerId: 'wezterm',
      }),
    ).toEqual({
      path: '/tmp/cove-approved-workspace/project',
      openerId: 'wezterm',
    })

    try {
      normalizeOpenWorkspacePathPayload({
        path: '/tmp/cove-approved-workspace/project',
        openerId: 'unknown-app',
      })
      throw new Error('Expected normalizeOpenWorkspacePathPayload to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(OpenCoveAppError)
      expect((error as OpenCoveAppError).code).toBe('common.invalid_input')
      expect((error as OpenCoveAppError).message).toBe('The request was invalid.')
      expect(getAppErrorDebugMessage(error)).toBe('Invalid openerId for workspace:open-path')
    }
  })

  it('accepts a custom target id and keeps nothing but the path, the id and the project root', async () => {
    const { normalizeOpenWorkspacePathPayload } =
      await import('../../../src/contexts/workspace/presentation/main-ipc/validate')

    expect(
      normalizeOpenWorkspacePathPayload({
        path: '/tmp/cove-approved-workspace/project',
        openerId: 'custom:0b1f3c52-6b0e-4f5e-9c5f-5d4f7b3e2a10',
        projectRoot: '/tmp/cove-approved-workspace',
        program: '/bin/sh',
        args: ['-c', 'id'],
        shell: true,
      }),
    ).toEqual({
      path: '/tmp/cove-approved-workspace/project',
      openerId: 'custom:0b1f3c52-6b0e-4f5e-9c5f-5d4f7b3e2a10',
      projectRoot: '/tmp/cove-approved-workspace',
    })
  })

  it.each(['custom:', 'custom:a b', 'custom:../x', 'custom:a;b', 'Custom:a', 'custom', 'wezterm2'])(
    'rejects the opener id %s',
    async openerId => {
      const { normalizeOpenWorkspacePathPayload } =
        await import('../../../src/contexts/workspace/presentation/main-ipc/validate')

      expect(() =>
        normalizeOpenWorkspacePathPayload({ path: '/tmp/cove-approved-workspace', openerId }),
      ).toThrow()
    },
  )

  it('normalizes the optional folder of the opener list', async () => {
    const { normalizeListWorkspacePathOpenersPayload } =
      await import('../../../src/contexts/workspace/presentation/main-ipc/validate')

    expect(normalizeListWorkspacePathOpenersPayload(undefined)).toEqual({})
    expect(normalizeListWorkspacePathOpenersPayload(null)).toEqual({})
    expect(
      normalizeListWorkspacePathOpenersPayload({ path: '/work/app', projectRoot: '/work', x: 1 }),
    ).toEqual({ path: '/work/app', projectRoot: '/work' })
    expect(() => normalizeListWorkspacePathOpenersPayload({ path: 'relative' })).toThrow()
    expect(() => normalizeListWorkspacePathOpenersPayload({ path: 3 })).toThrow()
  })
})
