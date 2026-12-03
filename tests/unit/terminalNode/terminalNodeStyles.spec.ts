import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const rendererStylesDir = join(process.cwd(), 'src', 'app', 'renderer', 'styles')

function readRendererStyle(fileName: string): string {
  return readFileSync(join(rendererStylesDir, fileName), 'utf8')
}

describe('terminal node styles', () => {
  it('reserves horizontal xterm padding so DOM glyph overhang is not clipped at the terminal edge', () => {
    const css = readRendererStyle('terminal-node.css')

    expect(css).toMatch(/\.terminal-node__terminal\s+\.xterm\s*{[^}]*\bpadding:\s*8px;\s*[^}]*}/s)
  })

  it('keeps DOM renderer row overflow visible despite xterm inline row clipping', () => {
    const css = readRendererStyle('terminal-node.webgl-layout.css')

    expect(css).toContain(
      ".terminal-node__terminal[data-cove-terminal-renderer='dom'] .xterm-rows > div",
    )
    expect(css).toMatch(/\boverflow:\s*visible\s*!important;/)
  })

  it('force hides the xterm overview ruler so resume decorations cannot draw a vertical line', () => {
    const css = readRendererStyle('terminal-node.css')

    expect(css).toMatch(
      /\.terminal-node__terminal\s+\.xterm-decoration-overview-ruler\s*{[^}]*\bdisplay:\s*none\s*!important;[^}]*\bwidth:\s*0\s*!important;[^}]*\bopacity:\s*0\s*!important;[^}]*\bpointer-events:\s*none\s*!important;[^}]*}/s,
    )
  })

  it('keeps terminal side resize hitboxes easy to grab', () => {
    const css = readRendererStyle('terminal-node.css')

    expect(css).toMatch(
      /\.terminal-node__resizer--left,\s*\.terminal-node__resizer--right\s*{[^}]*\bwidth:\s*10px;[^}]*}/s,
    )
  })

  describe('geometry notice overlay (#712)', () => {
    const allStyles = () =>
      ['terminal-node.css', 'terminal-node.recovery.css'].map(readRendererStyle).join('\n')

    function readRuleBodies(css: string, selector: string): string[] {
      const bodies: string[] = []
      for (const match of css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+){([^{}]*)}/g)) {
        const selectors = match[1].split(',').map(entry => entry.trim())
        if (selectors.includes(selector)) {
          bodies.push(match[2])
        }
      }
      return bodies
    }

    it('floats the overlay layer inside the positioned body, passing pointer events through', () => {
      const css = allStyles()
      const body = readRuleBodies(css, '.terminal-node__body').join('\n')
      const layer = readRuleBodies(css, '.terminal-node__overlay-layer').join('\n')

      expect(body).toMatch(/\bposition:\s*relative\b/)
      expect(layer).toMatch(/\bposition:\s*absolute\b/)
      expect(layer).toMatch(/\binset:\s*0\b/)
      expect(layer).toMatch(/\bpointer-events:\s*none\b/)
      // Below the Find bar (z-index 4), which must stay usable.
      expect(layer).toMatch(/\bz-index:\s*3\b/)
    })

    it('takes the geometry notice out of flow, interactive only within its own box', () => {
      const css = allStyles()
      const notice = readRuleBodies(css, '.terminal-node__geometry-feedback').join('\n')

      expect(notice).toMatch(/\bposition:\s*absolute\b/)
      expect(notice).toMatch(/\btop:\s*0\b/)
      expect(notice).toMatch(/\bpointer-events:\s*auto\b/)
      // No in-flow sizing rule: a flex item would again take layout space from the body.
      expect(notice).not.toMatch(/\bflex\s*:/)
      expect(notice).not.toMatch(/\bposition:\s*(static|relative|sticky)\b/)
    })

    it('keeps the notice look: it still wears the shared warning surface rules', () => {
      const shared = readRuleBodies(allStyles(), '.terminal-node__recovery-issue').join('\n')

      expect(shared).toContain('var(--cove-warning-surface)')
      expect(shared).toContain('var(--cove-warning-border)')
    })
  })
})
