/** Only the desktop app can turn a dropped file into a path on this computer. */
function pathReader(): ((file: File) => string) | null {
  const api = window.opencoveApi
  return api?.meta?.runtime === 'electron' && typeof api.filesystem?.getPathForFile === 'function'
    ? file => api.filesystem.getPathForFile(file)
    : null
}

export function canDropFolders(): boolean {
  return pathReader() !== null
}

/** The path of the first dropped folder; null when files, or nothing with a path, were dropped. */
export function readDroppedFolder(transfer: DataTransfer): string | null {
  const readPath = pathReader()
  for (const item of Array.from(transfer.items)) {
    const file = item.webkitGetAsEntry()?.isDirectory ? item.getAsFile() : null
    const path = file ? (readPath?.(file) ?? '') : ''
    if (path.length > 0) {
      return path
    }
  }
  return null
}
