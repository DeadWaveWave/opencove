import { describe, expect, it } from 'vitest'
import { createAppError, formatAppErrorMessage } from '../../../src/shared/errors/appError'
import { describeExplorerReadError } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceDirectoryBrowser.errors'

// #888: what the explorer shows for a failed root read, and which action can help. A retry is
// offered only where it can succeed, Approve folder only for an unapproved local folder.

const t = (key: string): string => key
const local = { remoteMount: false, t } as const
const remote = { remoteMount: true, t } as const

const notApproved = (): Error => createAppError('common.approved_path_required')
const outsideMount = (): Error =>
  createAppError('common.invalid_input', { params: { reason: 'outside_mount' } })
const notFound = (): Error =>
  createAppError('filesystem.read_directory_failed', { params: { reason: 'not_found' } })

describe('describeExplorerReadError', () => {
  it('offers Approve folder, and no retry, for an unapproved local folder', () => {
    expect(describeExplorerReadError(notApproved(), local)).toEqual({
      message: formatAppErrorMessage(createAppError('common.approved_path_required')),
      kind: 'approve',
    })
    expect(describeExplorerReadError(notApproved(), local).message).toContain('approved workspaces')
  })

  it('offers neither action for an approval refusal that came from a Worker', () => {
    expect(describeExplorerReadError(notApproved(), remote).kind).toBe('none')
  })

  it('offers retry for a folder that no longer exists, with the existing message', () => {
    expect(describeExplorerReadError(notFound(), local)).toEqual({
      message: formatAppErrorMessage(notFound() as never),
      kind: 'retry',
    })
  })

  it('explains an out-of-mount read on a local binding and offers retry, which re-resolves it', () => {
    expect(describeExplorerReadError(outsideMount(), local)).toEqual({
      message: 'spaceExplorer.outsideMount',
      kind: 'retry',
    })
  })

  it('explains an out-of-mount read on a Worker binding and offers nothing', () => {
    expect(describeExplorerReadError(outsideMount(), remote)).toEqual({
      message: 'spaceExplorer.outsideWorkerMount',
      kind: 'none',
    })
  })

  it('offers retry when a Worker is offline', () => {
    const error = createAppError('worker.unavailable')
    expect(describeExplorerReadError(error, remote)).toEqual({
      message: formatAppErrorMessage(error as never),
      kind: 'retry',
    })
  })

  it('offers retry with the plain message for an error it does not know', () => {
    expect(describeExplorerReadError(new Error('boom'), local)).toEqual({
      message: 'boom',
      kind: 'retry',
    })
  })
})
