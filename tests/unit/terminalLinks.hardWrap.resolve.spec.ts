import { expect, it, vi } from 'vitest'
import { resolveTerminalLinkTarget } from '../../src/contexts/terminal/application/links/resolveTerminalLinkTarget'

const source = {
  cwd: '/repo',
  cwdSource: 'observed' as const,
  endpointId: 'remote',
  mountId: 'mount',
}
const fallback = { kind: 'file' as const, rawTarget: 'ources/a.ts', line: 3, column: 4 }
const input = { kind: 'file' as const, rawTarget: 'Sources/a.ts', line: 23, fallback }

it('stats the joined identity first and keeps its selection when it exists', async () => {
  const stat = vi.fn().mockResolvedValue({ kind: 'file' })
  expect(await resolveTerminalLinkTarget(input, source, stat)).toMatchObject({
    status: 'resolved',
    target: { path: '/repo/Sources/a.ts', line: 23 },
  })
  expect(stat).toHaveBeenCalledExactlyOnceWith({
    uri: 'file:///repo/Sources/a.ts',
    endpointId: 'remote',
    mountId: 'mount',
  })
})

it.each([null, { reason: 'not_found' }])(
  'resolves the original fragment only after not_found (%s)',
  async missing => {
    const stat = vi.fn().mockResolvedValueOnce(missing).mockResolvedValueOnce({ kind: 'file' })
    expect(await resolveTerminalLinkTarget(input, source, stat)).toMatchObject({
      status: 'resolved',
      target: { path: '/repo/ources/a.ts', line: 3, column: 4 },
      fallback,
    })
    expect(stat.mock.calls.map(([reference]) => reference.uri)).toEqual([
      'file:///repo/Sources/a.ts',
      'file:///repo/ources/a.ts',
    ])
  },
)

it.each(['not_approved', 'outside_mount', 'forbidden', 'unavailable'] as const)(
  'never tries the fragment after %s',
  async reason => {
    const stat = vi.fn().mockResolvedValue({ reason })
    expect(await resolveTerminalLinkTarget(input, source, stat)).toEqual({
      status: 'unresolved',
      reason,
    })
    expect(stat).toHaveBeenCalledOnce()
  },
)

it('retains the fragment identity when its own consent is needed', async () => {
  const stat = vi
    .fn()
    .mockResolvedValueOnce({ reason: 'not_found' })
    .mockResolvedValueOnce({ reason: 'not_approved' })
  expect(await resolveTerminalLinkTarget(input, source, stat)).toEqual({
    status: 'unresolved',
    reason: 'not_approved',
    fallback,
  })
})

it('keeps launch-directory confirmation for a fallback and does not swallow transport exceptions', async () => {
  const stat = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce({ kind: 'file' })
  expect(
    await resolveTerminalLinkTarget(input, { ...source, cwdSource: 'launch' }, stat),
  ).toMatchObject({ status: 'confirmation_required', fallback })
  stat.mockReset().mockRejectedValue(new Error('offline'))
  expect(await resolveTerminalLinkTarget(input, source, stat)).toEqual({
    status: 'unresolved',
    reason: 'unavailable',
  })
  expect(stat).toHaveBeenCalledOnce()
})
