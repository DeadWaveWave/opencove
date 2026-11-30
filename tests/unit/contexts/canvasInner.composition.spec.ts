import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// S9 of #647, PR 5: `WorkspaceCanvasInner` is a composition root. It calls the feature hooks,
// composes the two command objects and renders the providers, the flow host and the effects; it
// holds no inline logic, no lambda in its JSX and no subscription. The source is read, so a
// callback or a subscription that comes back fails here whatever it is called.

const COMPONENTS_DIR = 'src/contexts/workspace/presentation/renderer/components/'
const INNER = `${COMPONENTS_DIR}WorkspaceCanvasInner.tsx`
const CANVAS_DIR = `${COMPONENTS_DIR}workspaceCanvas/`

const text = readFileSync(INNER, 'utf8')
const source = ts.createSourceFile(INNER, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)

describe('WorkspaceCanvasInner is composition', () => {
  it('is at most 250 lines', () => {
    expect(text.split('\n').length).toBeLessThanOrEqual(250)
  })

  it('has no function expression in a JSX attribute', () => {
    const lambdas: string[] = []
    const visit = (node: ts.Node): void => {
      if (
        ts.isJsxAttribute(node) &&
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression &&
        (ts.isArrowFunction(node.initializer.expression) ||
          ts.isFunctionExpression(node.initializer.expression))
      ) {
        lambdas.push(node.name.getText(source))
      }
      ts.forEachChild(node, visit)
    }
    visit(source)

    expect(lambdas).toEqual([])
  })

  it('has no arrow or function expression at all: every callback is a named function', () => {
    const inline: string[] = []
    const visit = (node: ts.Node): void => {
      if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
        inline.push(node.getText(source).slice(0, 40))
      }
      ts.forEachChild(node, visit)
    }
    visit(source)

    expect(inline).toEqual([])
  })

  it('subscribes to no store', () => {
    expect(text).not.toMatch(
      /\b(useCanvasDocument|useCanvasSelection|useCanvasUi|useCanvasInteraction|useStore|useSyncExternalStore|useAppStore)\b/,
    )
  })

  // A reader called while the root renders would read the document at that render and no later:
  // Inner does not render for a write, so the value would go stale. Commands read when they run.
  it.each([INNER, `${CANVAS_DIR}hooks/useCanvasCommands.ts`])(
    'reads no document, selection or ui value while it renders (%s)',
    file => {
      const code = readFileSync(file, 'utf8')

      expect(code).not.toMatch(/\buseRead\w+\(\)\(\)/)
      expect(code).not.toMatch(/\bread(Document|Selection|Ui|Interaction)\(\)/)
    },
  )

  it('composes both command objects and renders the effects after the host', () => {
    expect(text).toMatch(/\buseComposedCanvasNodeCommands\b/)
    expect(text).toMatch(/\buseComposedCanvasCommands\b/)
    expect(text.indexOf('<CanvasFlowHost')).toBeGreaterThan(-1)
    expect(text.indexOf('<CanvasEffects')).toBeGreaterThan(text.indexOf('<CanvasFlowHost'))
  })

  it('hands the Providers named creators, not the node store, and runs no shortcut hook itself', () => {
    expect(text).not.toMatch(/\bnodeStore=\{nodeStore\}/)
    expect(text).not.toMatch(/\buseWorkspaceCanvasShortcutActions\b/)
    expect(text).not.toMatch(/\buseWorkspaceCanvasRoleUi\b/)
    expect(text).not.toMatch(/\buseSelectedNodeLabelColorOverride\b/)
  })

  it('leaves the shortcuts to the effects component, which reads the commands', () => {
    const effects = readFileSync(`${CANVAS_DIR}CanvasEffects.tsx`, 'utf8')

    expect(effects).toMatch(/\buseWorkspaceCanvasShortcutActions\b/)
    expect(effects).toMatch(/\buseCanvasCommands\b/)
  })
})
