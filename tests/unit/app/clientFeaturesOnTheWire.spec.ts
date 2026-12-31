import { expect, it } from 'vitest'
import { normalizeInvokeRequest } from '../../../src/app/main/controlSurface/validate'

it('takes what a caller declares, and adds nothing for one that declares nothing', () => {
  const wire = { kind: 'command', id: 'session.kill', payload: { sessionId: 'runtime' } }
  expect(normalizeInvokeRequest(wire).clientFeatures).toBeUndefined()
  expect(
    normalizeInvokeRequest({ ...wire, clientFeatures: { managedClaudeResumeBindingV1: true } })
      .clientFeatures,
  ).toEqual({ managedClaudeResumeBindingV1: true })
  expect(() =>
    normalizeInvokeRequest({ ...wire, clientFeatures: { managedClaudeResumeBindingV1: false } }),
  ).toThrow()
})
