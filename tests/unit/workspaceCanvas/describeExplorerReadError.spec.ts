import { describe, expect, it } from 'vitest'
import { translate } from '../../../src/app/renderer/i18n'
import { createAppError, formatAppErrorMessage } from '../../../src/shared/errors/appError'
import { describeExplorerReadError } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/WorkspaceDirectoryBrowser.errors'

// #888: what the explorer shows for a failed root read, and which action can help. A retry is
// offered only where it can succeed, Approve folder only for an unapproved local folder.

const t = (key: string): string => key
const local = { remoteMount: false, t } as const
const remote = { remoteMount: true, t } as const
// The mounts could not be listed: whether the stored mount is a Worker's is not known.
const unknown = { remoteMount: null, t } as const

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

  // After a fresh binding, an out-of-mount read means the resolver and the main-side fence disagree
  // (#894); a retry cannot fix that.
  it('explains an out-of-mount read on a local binding and offers nothing', () => {
    expect(describeExplorerReadError(outsideMount(), local)).toEqual({
      message: 'spaceExplorer.outsideMount',
      kind: 'none',
    })
  })

  it('offers nothing for an out-of-mount read when it is not known whether the mount is remote', () => {
    expect(describeExplorerReadError(outsideMount(), unknown).kind).toBe('none')
  })

  it('does not offer Approve folder when it is not known whether the mount is remote, but offers retry', () => {
    expect(describeExplorerReadError(notApproved(), unknown).kind).toBe('retry')
  })

  it('gives the plain message and retry for an invalid input that is not an out-of-mount read', () => {
    const error = createAppError('common.invalid_input', { params: {} })
    expect(describeExplorerReadError(error, local)).toEqual({
      message: formatAppErrorMessage(error as never),
      kind: 'retry',
    })
  })

  it('has an English outside-mount text that does not promise a retry', () => {
    const text = translate('spaceExplorer.outsideMount')
    expect(text).toBe(
      "This folder is outside the project's mounted folder and can't be shown here.",
    )
    expect(text).not.toMatch(/retry/i)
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
