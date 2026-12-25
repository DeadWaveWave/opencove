import { expect, it } from 'vitest'
import { deltaE } from '../../../src/shared/design/oklch'
import { generateFamilyTheme } from '../../../src/shared/design/themeGenerator'
import { readWallPalette } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/view/pixelWall/wallPalette'

it('carries accent[8] for generated themes and a coloured fallback for the others', () => {
  const host = document.createElement('div')
  document.body.append(host)
  try {
    const fallback = readWallPalette(host)
    expect(fallback.spot).not.toEqual([255, 255, 255])
    expect(deltaE(fallback.spot, [255, 255, 255])).toBeGreaterThan(10)
    host.style.setProperty('--cove-accent', '#5b9cf0')
    expect(readWallPalette(host).spot).toEqual([91, 156, 240])
    for (const appearance of ['dark', 'light'] as const) {
      const theme = generateFamilyTheme('cove', appearance)
      expect(theme.pixel.spot).toEqual(theme.accent[8])
    }
  } finally {
    host.remove()
  }
})
