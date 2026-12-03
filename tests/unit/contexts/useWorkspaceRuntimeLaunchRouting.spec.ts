import { describe, expect, it } from 'vitest'
import { shouldUseControlSurfacePlainRuntime } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useWorkspaceRuntimeLaunchRouting'

// A launch whose directory is inside the project's root stays on the project's own runtime; only a
// directory outside it goes through the control surface.
describe('shouldUseControlSurfacePlainRuntime', () => {
  const route = (workspacePath: string, executionDirectory: string) =>
    shouldUseControlSurfacePlainRuntime({ workspacePath, executionDirectory })

  it('keeps the project runtime for the root and for a subdirectory', () => {
    expect(route('/repo', '/repo')).toBe(false)
    expect(route('/repo', '/repo/packages/app')).toBe(false)
  })

  it('goes through the control surface outside the root, including a prefix sibling', () => {
    expect(route('/repo', '/elsewhere')).toBe(true)
    expect(route('/repo', '/repo2/app')).toBe(true)
  })

  it('keeps the project runtime for a subdirectory that differs only in letter case on a Windows volume', () => {
    expect(route('C:\\Repo', 'c:\\repo\\sub')).toBe(false)
    expect(route('C:\\Repo', 'C:\\REPO\\sub')).toBe(false)
  })

  it('treats POSIX letter case as a different directory', () => {
    expect(route('/Repo', '/repo/sub')).toBe(true)
  })

  it('never routes an empty directory away', () => {
    expect(route('/repo', '')).toBe(false)
    expect(route('', '/repo')).toBe(false)
  })
})
