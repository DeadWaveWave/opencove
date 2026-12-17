/**
 * The bytes of a canvas image asset, through the desktop bridge; null when the bridge has no image
 * store (the web canvas) or the asset is gone. Reads only: nothing is cached or written here.
 */
export async function readCanvasImageBytes(assetId: string): Promise<Uint8Array | null> {
  const read = window.opencoveApi?.workspace?.readCanvasImage
  if (typeof read !== 'function') {
    return null
  }
  const result = await read({ assetId })
  return result && result.bytes instanceof Uint8Array && result.bytes.byteLength > 0
    ? result.bytes
    : null
}
