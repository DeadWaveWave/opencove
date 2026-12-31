// @vitest-environment node
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, expect, it } from 'vitest'
import { classifyManagedSshBootstrapFailure } from '../../../src/app/main/controlSurface/topology/managedSshRuntimeSupport'
import { probeManagedRuntime } from '../../../src/contexts/topology/infrastructure/managedRuntime/managedRuntimeProbe'
import { runtimeBuildFixture } from '../../helpers/runtimeBuild'

async function withRuntime(value: unknown, status: number, check: (port: number) => Promise<void>) {
  const server = createServer((_, response) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(value))
  })
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  try {
    await check((server.address() as AddressInfo).port)
  } finally {
    server.closeAllConnections()
    await new Promise<void>(done => server.close(() => done()))
  }
}

/** What the Desktop makes of the refusal that the remote runtime prints on stderr. */
async function refusalKind(port: number): Promise<string> {
  const refusal = await probeManagedRuntime({
    port,
    token: 'expected',
    deploymentId: 'endpoint',
  }).then(
    () => 'accepted',
    (error: Error) => error.message,
  )
  return classifyManagedSshBootstrapFailure(refusal)
}

describe('managed runtime readiness', () => {
  it('reports rejected credentials immediately instead of polling startup', async () => {
    await withRuntime({}, 401, async port => {
      await expect(
        probeManagedRuntime({ port, token: 'expected', deploymentId: 'endpoint' }),
      ).rejects.toThrow('credential_mismatch')
    })
  })

  it('does not accept HTTP 200 or a bare ping as proof of a matching worker', async () => {
    await withRuntime({ ok: true, value: { ok: true } }, 200, async port => {
      expect(await refusalKind(port)).toBe('runtime_identity_unproven')
    })
  })

  it('does not attach to another deployment even when its build and credential work', async () => {
    await withRuntime(
      {
        ok: true,
        value: {
          runtimeBuild: runtimeBuildFixture,
          deploymentId: 'other',
          instanceId: 'instance',
          runtimeReady: true,
        },
      },
      200,
      async port => {
        expect(await refusalKind(port)).toBe('runtime_identity_unproven')
      },
    )
  })
})

it('keeps the printed code that a Desktop and a remote runtime exchange', () => {
  expect(classifyManagedSshBootstrapFailure('[opencove-bootstrap:runtime_legacy] detail')).toBe(
    'runtime_identity_unproven',
  )
})
