import { useEffect, useState } from 'react'
import type { ImageNodeData } from '../../../../types'
import { readCanvasImageBytes } from '../../../../utils/canvasImageApi'
import { CARD_HEIGHT, CARD_WIDTH } from './cardMosaic'

/**
 * An image card's pile is the image itself: the image, cropped to the card's shape, shrunk to one
 * colour per 4px. Sampled once per asset; the bytes come from the same read the image window uses.
 */
export interface ImageColorGrid {
  id: string
  cols: number
  rows: number
  /** RGB triples, row by row. */
  data: Uint8Array
}

const COLS = CARD_WIDTH / 4
const ROWS = CARD_HEIGHT / 4
const KEPT = 48
const samples = new Map<string, Promise<ImageColorGrid | null>>()

async function sample(image: ImageNodeData): Promise<ImageColorGrid | null> {
  if (typeof createImageBitmap !== 'function') {
    return null
  }
  const bytes = await readCanvasImageBytes(image.assetId)
  if (!bytes) {
    return null
  }
  const full = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: image.mimeType }))
  // Cover crop: the card's aspect from the middle of the image.
  const aspect = CARD_WIDTH / CARD_HEIGHT
  const width = Math.min(full.width, full.height * aspect)
  const height = width / aspect
  const small = await createImageBitmap(
    full,
    (full.width - width) / 2,
    (full.height - height) / 2,
    width,
    height,
    { resizeWidth: COLS, resizeHeight: ROWS, resizeQuality: 'medium' },
  )
  full.close()
  const canvas = document.createElement('canvas')
  canvas.width = COLS
  canvas.height = ROWS
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) {
    small.close()
    return null
  }
  context.drawImage(small, 0, 0)
  small.close()
  const rgba = context.getImageData(0, 0, COLS, ROWS).data
  const data = new Uint8Array(COLS * ROWS * 3)
  for (let index = 0; index < COLS * ROWS; index += 1) {
    data[index * 3] = rgba[index * 4]!
    data[index * 3 + 1] = rgba[index * 4 + 1]!
    data[index * 3 + 2] = rgba[index * 4 + 2]!
  }
  return { id: image.assetId, cols: COLS, rows: ROWS, data }
}

function sampleOnce(image: ImageNodeData): Promise<ImageColorGrid | null> {
  let pending = samples.get(image.assetId)
  if (!pending) {
    pending = sample(image).catch(() => null)
    samples.set(image.assetId, pending)
    if (samples.size > KEPT) {
      samples.delete(samples.keys().next().value!)
    }
  }
  return pending
}

/** The image's colour grid, or null until sampled (the card shows its media ramp meanwhile). */
export function useCardImageColors(image: ImageNodeData | null): ImageColorGrid | null {
  const [grid, setGrid] = useState<ImageColorGrid | null>(null)
  const assetId = image?.assetId ?? null
  const mimeType = image?.mimeType
  useEffect(() => {
    if (!assetId || !mimeType) {
      return
    }
    let live = true
    void sampleOnce({
      assetId,
      mimeType,
      fileName: null,
      naturalWidth: null,
      naturalHeight: null,
    }).then(result => {
      if (live) {
        setGrid(result)
      }
    })
    return () => {
      live = false
    }
  }, [assetId, mimeType])
  return grid?.id === assetId ? grid : null
}
