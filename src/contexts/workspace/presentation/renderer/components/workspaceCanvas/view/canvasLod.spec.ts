import { describe, expect, it } from 'vitest'
import {
  CANVAS_FAR_ENTER_ZOOM,
  CANVAS_FAR_EXIT_ZOOM,
  quantizeCardZoom,
  resolveCanvasLod,
  resolveCardLod,
  resolveWindowLod,
  type CardLod,
  type WindowLod,
} from './canvasLod'

describe('canvas level of detail', () => {
  it('enters far view at 25% and returns to near only above 28%', () => {
    expect(CANVAS_FAR_ENTER_ZOOM).toBe(0.25)
    expect(CANVAS_FAR_EXIT_ZOOM).toBe(0.28)
    expect(resolveCanvasLod(0.26, 'near')).toBe('near')
    expect(resolveCanvasLod(0.25, 'near')).toBe('far')
    expect(resolveCanvasLod(0.1, 'near')).toBe('far')
    expect(resolveCanvasLod(0.27, 'far')).toBe('far')
    expect(resolveCanvasLod(0.28, 'far')).toBe('far')
    expect(resolveCanvasLod(0.281, 'far')).toBe('near')
    expect(resolveCanvasLod(2, 'far')).toBe('near')
  })

  it('stays near for zoom values a viewport cannot have', () => {
    for (const zoom of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(resolveCanvasLod(zoom, 'far')).toBe('near')
    }
  })

  it('is near whenever far view is turned off', () => {
    expect(resolveCanvasLod(0.1, 'near', false)).toBe('near')
    expect(resolveCanvasLod(0.1, 'far', false)).toBe('near')
  })
})

describe('window level of detail', () => {
  const walk = (zooms: number[], start: WindowLod = 'live') => {
    let lod = start
    return zooms.map(zoom => (lod = resolveWindowLod(zoom, lod)))
  }

  it('steps down live → glance → tile → space as the canvas zooms out', () => {
    expect(walk([1, 0.55, 0.54, 0.23, 0.22, 0.21, 0.2, 0.05])).toEqual([
      'live',
      'live',
      'glance',
      'glance',
      'tile',
      'tile',
      'space',
      'space',
    ])
  })

  it('steps back up only past a small gap', () => {
    expect(walk([0.21, 0.22, 0.221], 'space')).toEqual(['space', 'space', 'tile'])
    expect(walk([0.23, 0.24, 0.241], 'tile')).toEqual(['tile', 'tile', 'glance'])
    expect(walk([0.56, 0.59, 0.6], 'glance')).toEqual(['glance', 'glance', 'live'])
  })

  it('keeps something to read on the cards of a project that just fits on a laptop', () => {
    for (const previous of ['live', 'glance', 'tile', 'space'] as const) {
      expect(resolveWindowLod(0.2495, previous)).toBe('glance')
    }
  })

  it('keeps windows live when far view is turned off or the zoom is not one', () => {
    expect(resolveWindowLod(0.1, 'space', false)).toBe('live')
    expect(resolveWindowLod(Number.NaN, 'glance')).toBe('live')
  })
})

describe('collapsed card level of detail', () => {
  const walk = (zooms: number[], start: CardLod = 'full') => {
    let lod = start
    return zooms.map(zoom => (lod = resolveCardLod(zoom, lod)))
  }

  it('steps down full → title → glyph → dot as the canvas zooms out', () => {
    expect(walk([1, 0.6, 0.59, 0.4, 0.26, 0.25, 0.2, 0.163, 0.162, 0.05])).toEqual([
      'full',
      'full',
      'title',
      'title',
      'title',
      'glyph',
      'glyph',
      'glyph',
      'dot',
      'dot',
    ])
  })

  it('steps back up only past a small gap, so a band edge never flickers', () => {
    expect(walk([0.17, 0.175, 0.176], 'dot')).toEqual(['dot', 'dot', 'glyph'])
    expect(walk([0.27, 0.28, 0.281], 'glyph')).toEqual(['glyph', 'glyph', 'title'])
    expect(walk([0.61, 0.62], 'title')).toEqual(['title', 'full'])
    // Jumping in from far away lands on the right band at once.
    expect(resolveCardLod(0.1, 'full')).toBe('dot')
    expect(resolveCardLod(1.5, 'dot')).toBe('full')
  })

  it('follows the canvas far thresholds whether or not far tiles are on', () => {
    expect(resolveCardLod(CANVAS_FAR_ENTER_ZOOM, 'title')).toBe('glyph')
    expect(resolveCardLod(CANVAS_FAR_EXIT_ZOOM, 'glyph')).toBe('glyph')
  })

  it('is full for zoom values a viewport cannot have', () => {
    for (const zoom of [0, -1, Number.NaN]) {
      expect(resolveCardLod(zoom, 'dot')).toBe('full')
    }
  })

  it('writes the band zoom in 2% steps', () => {
    expect(quantizeCardZoom(0.333)).toBe('0.34')
    expect(quantizeCardZoom(0.339)).toBe('0.34')
    expect(quantizeCardZoom(0.241)).toBe('0.24')
  })
})
