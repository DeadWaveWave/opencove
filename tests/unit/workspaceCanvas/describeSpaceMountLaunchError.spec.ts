import { describe, expect, it } from 'vitest'
import { translate } from '../../../src/app/renderer/i18n'
import { createAppError } from '../../../src/shared/errors/appError'
import {
  describeSpaceMountLaunchError,
  toErrorMessage,
} from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'

// #892: what a terminal or agent launch shows when the mount fence rejects the Space directory
// as outside its mount root. The launch is not retried, so the message is the whole failure.

const t = (key: string): string => key
const remote = { remoteMount: true, t } as const
const local = { remoteMount: false, t } as const

const outsideMount = (): Error =>
  createAppError('common.invalid_input', { params: { reason: 'outside_mount' } })
const invalidInput = (): Error => createAppError('common.invalid_input', { params: {} })

describe('describeSpaceMountLaunchError', () => {
  it('names the Worker mount for an out-of-root read on a remote binding', () => {
    expect(describeSpaceMountLaunchError(outsideMount(), remote)).toBe(
      'messages.spaceDirectoryOutsideWorkerMount',
    )
  })

  it('names the project mount for an out-of-root read on a local binding', () => {
    expect(describeSpaceMountLaunchError(outsideMount(), local)).toBe(
      'messages.spaceDirectoryOutsideLocalMount',
    )
  })

  it('keeps the existing message for a launch failure that is not an out-of-mount read', () => {
    expect(describeSpaceMountLaunchError(invalidInput(), remote)).toBe(
      toErrorMessage(invalidInput()),
    )
    expect(describeSpaceMountLaunchError(new Error('boom'), remote)).toBe('boom')
  })

  it('renders the translated message for a remote out-of-mount launch failure', () => {
    const message = describeSpaceMountLaunchError(outsideMount(), {
      remoteMount: true,
      t: translate,
    })
    expect(message).toBe("This folder is outside the Worker's mounted folder.")
  })
})
