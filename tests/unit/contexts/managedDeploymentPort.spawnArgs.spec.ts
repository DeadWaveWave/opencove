import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), probe: vi.fn() }))

vi.mock('node:child_process', () => {
  const spawn = (...args: unknown[]) => mocks.spawn(...args)
  return { default: { spawn }, spawn }
})
vi.mock(
  '../../../src/contexts/topology/infrastructure/managedRuntime/ManagedDeploymentStore',
  () => ({
    ManagedDeploymentStore: class {
      dispose(): void {}
    },
  }),
)
vi.mock('../../../src/contexts/topology/infrastructure/managedRuntime/managedRuntimeProbe', () => ({
  probeManagedRuntime: (...args: unknown[]) => mocks.probe(...args),
  invokeManagedRuntime: vi.fn(),
}))

import { createManagedDeploymentPort } from '../../../src/contexts/topology/infrastructure/managedRuntime/createManagedDeploymentPort'

const tempDirs: string[] = []

afterEach(async () => {
  mocks.spawn.mockReset()
  mocks.probe.mockReset()
  await Promise.all(tempDirs.splice(0).map(dir => rm(dir, { recursive: true, force: true })))
})

describe('managed deployment port spawn arguments', () => {
  it('launches the candidate Worker labelled managed, never cli', async () => {
    const root = await mkdtemp(join(tmpdir(), 'opencove-managed-port-'))
    tempDirs.push(root)
    const profile = join(root, 'profile')
    const state = join(root, 'state')
    await mkdir(state, { recursive: true })

    mocks.spawn.mockReturnValue({ exitCode: null, unref: vi.fn(), once: vi.fn() })
    const observed = { instanceId: 'i-1' }
    mocks.probe.mockResolvedValue(observed)

    const port = await createManagedDeploymentPort({
      connection: { port: 4567, token: 'token', deploymentId: 'dep-1' },
      profile,
      state,
    })
    try {
      await port.start({ root: join(root, 'releases', 'current') } as never, 'op-1')
    } finally {
      port.dispose()
    }

    const args = mocks.spawn.mock.calls[0]?.[1] as string[]
    expect(args).toContain('--started-by=managed')
    expect(args).not.toContain('--started-by=cli')
  })
})
