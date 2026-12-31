import type { BrowserPermissionDecision } from '../../../shared/contracts/dto'

/**
 * The names a person decides about. They are Electron's names, but its one name for camera and
 * microphone, `media`, is split: an answer about one of them says nothing about the other.
 */
const DEVICE_BY_MEDIA_TYPE: Record<string, string | undefined> = {
  video: 'camera',
  audio: 'microphone',
}

/** What a request asks a person for. */
export function resolveRequestedPermissions(
  permission: string,
  mediaTypes: readonly string[] | undefined,
): string[] {
  if (permission !== 'media') {
    return [permission]
  }

  const devices = Object.entries(DEVICE_BY_MEDIA_TYPE).flatMap(([type, device]) =>
    device && mediaTypes?.includes(type) ? [device] : [],
  )
  // A request that does not name a device may use both.
  return devices.length > 0 ? devices : ['camera', 'microphone']
}

/**
 * What a person must have allowed for a permission check to be true. `null` when no answer covers
 * the check, so that it is never true.
 */
export function resolveCheckedPermission(
  permission: string,
  mediaType: string | undefined,
): string | null {
  switch (permission) {
    case 'media':
      // Without a type it is about turning and zooming the camera, which no question names.
      return DEVICE_BY_MEDIA_TYPE[mediaType ?? ''] ?? null
    case 'fileSystem':
      // It is about one file, and a true check alone lets the page read and overwrite that file.
      return null
    case 'midi':
      // Chromium asks for MIDI by its wider name only.
      return 'midiSysex'
    default:
      return permission
  }
}

/** The answer to a request for all of `decisions`, or `null` while a part is not decided. */
export function combinePermissionDecisions(
  decisions: readonly (BrowserPermissionDecision | null)[],
): BrowserPermissionDecision | null {
  if (decisions.includes('deny')) {
    return 'deny'
  }

  return decisions.every(decision => decision === 'allow') ? 'allow' : null
}
