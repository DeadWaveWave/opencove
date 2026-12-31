import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { scanStylesheets } from '../../support/stylesheetScan'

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

    it('floats the overlay layer inside the positioned body as a column, passing pointer events through', () => {
      const css = allStyles()
      const body = readRuleBodies(css, '.terminal-node__body').join('\n')
      const layer = readRuleBodies(css, '.terminal-node__overlay-layer').join('\n')

      expect(body).toMatch(/\bposition:\s*relative\b/)
      expect(layer).toMatch(/\bposition:\s*absolute\b/)
      expect(layer).toMatch(/\binset:\s*0\b/)
      expect(layer).toMatch(/\bpointer-events:\s*none\b/)
      // One column, so the notice and Find stack without overlapping.
      expect(layer).toMatch(/\bdisplay:\s*flex\b/)
      expect(layer).toMatch(/\bflex-direction:\s*column\b/)
      // Find keeps the level it had (4), now as the layer's.
      expect(layer).toMatch(/\bz-index:\s*4\b/)
    })

    it('keeps the notice and Find in the stack: interactive within their own box, full width and right-aligned', () => {
      const css = allStyles()
      const notice = readRuleBodies(css, '.terminal-node__geometry-feedback').join('\n')
      const find = readRuleBodies(css, '.terminal-node__find').join('\n')

      // A stretched flex item spans the body width, as the in-flow notice did.
      expect(notice).not.toMatch(/\balign-self:/)
      expect(notice).not.toMatch(/\b(position|width|max-width|left|right):/)
      // Pointer events come from the stack wrapper (S1), not from the notice itself.
      expect(notice).not.toMatch(/\bpointer-events:/)
      // Find is a stack item, not a second absolutely positioned layer.
      expect(find).not.toMatch(/\bposition:\s*absolute\b/)
      expect(find).toMatch(/\balign-self:\s*flex-end\b/)
      expect(find).toMatch(/\bmargin:\s*var\(--cove-spacing-2\) var\(--cove-spacing-2\) 0 0\b/)
      expect(find).toMatch(/\bpointer-events:\s*auto\b/)
      expect(find).toMatch(/\bwidth:\s*min\(430px,\s*calc\(100% - 16px\)\)/)
    })

    it('G2: no stylesheet narrows, moves or re-paints the shared notice or the geometry notice', () => {
      const scan = scanStylesheets()
      const shape = ['width', 'max-width', 'align-self', 'position']
      const shared = scan.rulesTargeting([
        'terminal-node__recovery-issue',
        'terminal-node__geometry-feedback',
      ])
      const paint = scan.rulesTargeting(['terminal-node__geometry-feedback'])

      expect(scan.sheetCount).toBeGreaterThan(100)
      // The notice stays a full-width stretched item of the stack (any sheet, any nesting).
      expect(
        shared.flatMap(rule =>
          shape.filter(prop => rule.declarations.has(prop)).map(prop => `${rule.selector} ${prop}`),
        ),
      ).toEqual([])
      // Its look is the shared rule's tint over the opaque backing, nothing of its own.
      expect(
        paint.flatMap(rule =>
          ['background', 'background-color']
            .filter(prop => rule.declarations.has(prop))
            .map(prop => `${rule.selector} ${prop}`),
        ),
      ).toEqual([])
    })

    it('G1: an unparsable stylesheet under src fails the scan instead of being skipped', () => {
      const dir = mkdtempSync(join(tmpdir(), 'scan-'))
      try {
        writeFileSync(join(dir, 'broken.css'), '.a { color: red; ')
        writeFileSync(join(dir, 'ok.css'), '.b { color: red; }')
        expect(() => scanStylesheets(dir)).toThrow()
        writeFileSync(
          join(dir, 'broken.css'),
          '@media (min-width: 1px) { .a { position: absolute } }',
        )
        const scan = scanStylesheets(dir)
        expect(scan.sheetCount).toBe(2)
        expect(scan.rulesTargeting(['a']).map(rule => rule.declarations.get('position'))).toEqual([
          'absolute',
        ])
      } finally {
        rmSync(dir, { recursive: true, force: true })
      }
    })

    it('S1: the notice stack is capped at 40% of the body and scrolls inside the cap', () => {
      const stack = readRuleBodies(allStyles(), '.terminal-node__notices').join('\n')

      expect(stack).toMatch(/\bmax-height:\s*40%/)
      expect(stack).toMatch(/\boverflow-y:\s*auto\b/)
      expect(stack).toMatch(/\boverscroll-behavior:\s*contain\b/)
      expect(stack).toMatch(/\bpointer-events:\s*auto\b/)
      expect(stack).toMatch(/\bflex:\s*none\b/)
      expect(stack).toMatch(/\bdisplay:\s*flex\b/)
      expect(stack).toMatch(/\bflex-direction:\s*column\b/)
      // The wrapper itself takes no space when empty: no padding, border or margin.
      expect(stack).not.toMatch(/\b(padding|border|margin)[a-z-]*:/)
    })

    it('S1: a notice in the stack keeps its own height, so the stack scrolls instead of squeezing it', () => {
      const item = readRuleBodies(allStyles(), '.terminal-node__notices > *').join('\n')

      expect(item).toMatch(/\bflex:\s*none\b/)
    })

    it.each(['.terminal-node__recovery-issue-action', '.terminal-node__recovery-issue-actions'])(
      'S1: %s stays in sight while the text beside it scrolls',
      selector => {
        const rule = readRuleBodies(allStyles(), selector).join('\n')

        expect(rule).toMatch(/\bposition:\s*sticky\b/)
        expect(rule).toMatch(/\btop:/)
        expect(rule).toMatch(/\bbottom:/)
      },
    )

    it.each(['.terminal-node__recovery-issue', '.terminal-node__error'])(
      'S2: %s floats over text on an opaque backing of the terminal background',
      selector => {
        const rule = readRuleBodies(allStyles(), selector).join('\n')

        expect(rule).toMatch(
          /\bbackground:\s*linear-gradient\(var\(--[\w-]+\),\s*var\(--[\w-]+\)\),\s*var\(--cove-terminal-background\)/,
        )
      },
    )

    it('S3: the terminal container paints in its own stacking context under the layer', () => {
      const css = ['terminal-node.css', 'terminal-node.webgl-layout.css']
        .map(readRendererStyle)
        .join('\n')
      const terminal = readRuleBodies(css, '.terminal-node__terminal').join('\n')

      expect(terminal).toMatch(/\bcontain:\s*paint\b/)
    })

    it('S4: the title bar keeps a fixed height that nothing can squeeze', () => {
      const header = readRuleBodies(
        readRendererStyle('theme-components.css'),
        "[data-cove-part='window-header']",
      ).join('\n')

      expect(header).toMatch(/\bheight:\s*var\(--cove-node-header-height\)/)
      expect(header).toMatch(/\bmin-height:\s*var\(--cove-node-header-height\)/)
      expect(header).toMatch(/\bflex-basis:\s*var\(--cove-node-header-height\)/)
      expect(header).toMatch(/\bflex-shrink:\s*0\b/)
    })

    it('S5: the window is a flex column and the body takes what the title bar leaves', () => {
      const css = allStyles()
      const node = readRuleBodies(css, '.terminal-node').join('\n')
      const body = readRuleBodies(css, '.terminal-node__body').join('\n')

      expect(node).toMatch(/\bdisplay:\s*flex\b/)
      expect(node).toMatch(/\bflex-direction:\s*column\b/)
      expect(body).toMatch(/\bflex:\s*1\b/)
      expect(body).toMatch(/\bmin-height:\s*0\b/)
      expect(body).toMatch(/\bposition:\s*relative\b/)
    })

    it('keeps the notice look: it still wears the shared warning surface rules', () => {
      const shared = readRuleBodies(allStyles(), '.terminal-node__recovery-issue').join('\n')

      expect(shared).toContain('var(--cove-warning-surface)')
      expect(shared).toContain('var(--cove-warning-border)')
    })
  })
})
