import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  handleAgentReloadRequest,
  readAgentReloadOutcome,
  registerAgentReloadExecutor,
  type AgentReloadChannel,
} from '../../../src/contexts/workspace/presentation/renderer/utils/agentReloadRequests'
import type { WindowIntentOutcome } from '../../../src/shared/contracts/dto/windowIntent'

const request = { requestId: 'request-1', projectId: 'project-a', nodeId: 'node-123', revision: 7 }
const cleanups: Array<() => void> = []

function mountCanvas(
  projectId: string,
  nodeIds: string[],
  outcome: () => Promise<WindowIntentOutcome | null> = async () => ({ ok: true }),
) {
  const reload = vi.fn(outcome)
  cleanups.push(
    registerAgentReloadExecutor(projectId, {
      hasAgentNode: nodeId => nodeIds.includes(nodeId),
      reload,
    }),
  )
  return reload
}

function channel(
  claimResult: Awaited<ReturnType<AgentReloadChannel['claim']>> = {
    granted: true,
    nodeId: 'node-123',
    claimId: 'claim-1',
  },
  appliedRevision = 7,
) {
  let clock = 0
  return {
    claim: vi.fn(async () => claimResult),
    decline: vi.fn(async () => {}),
    complete: vi.fn(async () => {}),
    appliedRevision: vi.fn(() => appliedRevision),
    now: () => clock,
    sleep: vi.fn(async (ms: number) => {
      clock += ms
    }),
  }
}

afterEach(() => {
  cleanups.splice(0).forEach(cleanup => cleanup())
})

describe('agent reload requests in a window', () => {
  it('declines when the project is not shown, and never switches projects', async () => {
    const otherProject = mountCanvas('project-b', ['node-123'])
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('not_shown')
    expect(c.claim).not.toHaveBeenCalled()
    expect(c.decline).toHaveBeenCalledWith('request-1')
    expect(otherProject).not.toHaveBeenCalled()
  })

  it('declines for a node its canvas does not hold once the revision is applied', async () => {
    mountCanvas('project-a', ['node-456'])
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('not_shown')
    expect(c.claim).not.toHaveBeenCalled()
    expect(c.decline).toHaveBeenCalledTimes(1)
  })

  it('waits for the revision that holds the agent before deciding', async () => {
    const nodeIds: string[] = []
    const reload = mountCanvas('project-a', nodeIds)
    let applied = 6
    const c = { ...channel(), appliedRevision: () => applied }
    c.sleep.mockImplementation(async () => {
      // The canonical refresh lands while the window waits.
      applied = 7
      nodeIds.push('node-123')
    })
    expect(await handleAgentReloadRequest(request, c)).toBe('reloaded')
    expect(c.decline).not.toHaveBeenCalled()
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('gives up after the bounded wait when the revision never arrives', async () => {
    mountCanvas('project-a', [])
    const c = channel(undefined, 3)
    expect(await handleAgentReloadRequest(request, c)).toBe('not_shown')
    const waited = c.sleep.mock.calls.reduce((sum, [ms]) => sum + ms, 0)
    expect(waited).toBeGreaterThanOrEqual(2_000)
    expect(waited).toBeLessThan(2_100)
  })

  it('reloads once after a granted claim and reports ok', async () => {
    const reload = mountCanvas('project-a', ['node-123'])
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('reloaded')
    expect(c.claim).toHaveBeenCalledWith('request-1')
    expect(reload).toHaveBeenCalledWith('node-123')
    expect(c.complete).toHaveBeenCalledWith('request-1', 'claim-1', { ok: true })
  })

  it('reports nothing when it is not known whether the agent restarted', async () => {
    mountCanvas('project-a', ['node-123'], async () => null)
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('unconfirmed')
    // The Worker and the CLI then say so themselves: not "did not restart".
    expect(c.complete).not.toHaveBeenCalled()
  })

  it('reports a failed reload with its message', async () => {
    mountCanvas('project-a', ['node-123'], async () => ({ ok: false, message: 'Resume missing' }))
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('failed')
    expect(c.complete).toHaveBeenCalledWith('request-1', 'claim-1', {
      ok: false,
      message: 'Resume missing',
    })
  })

  it('reports a reload that throws as failed', async () => {
    mountCanvas('project-a', ['node-123'], async () => {
      throw new Error('mount gone')
    })
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('failed')
    expect(c.complete).toHaveBeenCalledWith('request-1', 'claim-1', {
      ok: false,
      message: 'mount gone',
    })
  })

  it('does not reload after a refused claim', async () => {
    const reload = mountCanvas('project-a', ['node-123'])
    const c = channel({ granted: false })
    expect(await handleAgentReloadRequest(request, c)).toBe('claimed_elsewhere')
    expect(reload).not.toHaveBeenCalled()
    expect(c.complete).not.toHaveBeenCalled()
  })

  it('stops claiming once the canvas unmounts', async () => {
    const reload = mountCanvas('project-a', ['node-123'])
    cleanups.splice(0).forEach(cleanup => cleanup())
    const c = channel()
    expect(await handleAgentReloadRequest(request, c)).toBe('not_shown')
    expect(c.claim).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
})

describe('readAgentReloadOutcome', () => {
  it('reads the node the reload left behind', () => {
    expect(readAgentReloadOutcome({ data: { status: 'standby', lastError: null } })).toEqual({
      ok: true,
    })
    expect(readAgentReloadOutcome({ data: { status: 'failed', lastError: 'No binary' } })).toEqual({
      ok: false,
      message: 'No binary',
    })
    // Refused before the running session was ended: the agent runs on, and the caller is told why.
    expect(
      readAgentReloadOutcome({ data: { status: 'running', lastError: 'Outside the mount' } }),
    ).toEqual({ ok: false, message: 'Outside the mount' })
    expect(readAgentReloadOutcome(null)).toMatchObject({ ok: false })
  })
})
