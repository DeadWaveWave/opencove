import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript6'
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

  it('composes both command objects and renders the effects after the host', () => {
    expect(text).toMatch(/\buseCanvasNodeCommandsFromSources\b/)
    expect(readFileSync(`${CANVAS_DIR}hooks/useCanvasNodeCommandSources.ts`, 'utf8')).toMatch(
      /\buseComposedCanvasNodeCommands\b/,
    )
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

// #821 item 4 (I1): no hook that `WorkspaceCanvasInner` calls renders it for a user action, so none
// holds `useState` or `useReducer` for feature state: that state lives in the `ui` slice and the
// leaves subscribe to it. The allow-list below may only shrink. Each entry is a hook whose state
// does not render Inner, with the reason.
//
// Scope, on purpose: the check covers `hooks/` and `collapse/useCanvasCollapse.ts`, the hooks that
// Inner calls. A leaf component or a hook that only a leaf calls (the overlay's mount binding,
// the menus' dismissals) renders itself and not Inner, so its state is not what I1 forbids, and it
// lives next to its leaf instead of in `hooks/`. Keying the rule on Inner's call graph instead would
// need the type checker and was not worth it for this list.
const STATE_ALLOW_LIST: Record<string, string> = {
  'hooks/useLabelColorFilter.ts':
    'view-owned: the view calls it, and the filter survives a workspace switch (not Inner state)',
  'hooks/useCanvasNodeTypes.ts': 'a derivation: it holds the node types it last built, not state',
  'hooks/useWorkspaceDocumentNavigation.ts':
    'provider leaf: only WorkspaceCanvasProviders calls it, and the providers render for it',
}

const STATE_HOOKS = new Set(['useState', 'useReducer'])

/**
 * Where a source text calls `useState` or `useReducer`, or makes a way to call them: a call (bare
 * or through a namespace), an import or a re-export of either from 'react' under any name, and a
 * destructuring of either out of React or a namespace import. An alias hides the call from a check
 * that reads callee names, so the place that binds the name counts as well.
 */
function stateHookCalls(fileName: string, code: string): string[] {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const found: string[] = []
  const report = (node: ts.Node): void => {
    found.push(`${fileName}:${file.getLineAndCharacterOfPosition(node.getStart()).line + 1}`)
  }
  const fromReact = (specifier: ts.Expression | undefined): boolean =>
    specifier !== undefined && ts.isStringLiteral(specifier) && specifier.text === 'react'
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.name.text
        : ts.isIdentifier(node.expression)
          ? node.expression.text
          : ''
      if (STATE_HOOKS.has(callee)) {
        report(node)
      }
    } else if (ts.isImportSpecifier(node)) {
      const declaration = node.parent.parent.parent
      if (
        STATE_HOOKS.has((node.propertyName ?? node.name).text) &&
        fromReact(declaration.moduleSpecifier)
      ) {
        report(node)
      }
    } else if (ts.isExportSpecifier(node)) {
      const declaration = node.parent.parent
      if (
        STATE_HOOKS.has((node.propertyName ?? node.name).text) &&
        fromReact(declaration.moduleSpecifier)
      ) {
        report(node)
      }
    } else if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const key = node.propertyName ?? node.name
      if ((ts.isIdentifier(key) || ts.isStringLiteral(key)) && STATE_HOOKS.has(key.text)) {
        report(node)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

describe('no hook of WorkspaceCanvasInner holds feature state', () => {
  const trackedFiles = execFileSync(
    'git',
    ['ls-files', `${CANVAS_DIR}hooks/`, `${CANVAS_DIR}collapse/`],
    {
      encoding: 'utf8',
    },
  )
    .split('\n')
    .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file))
    .filter(file => file.includes('/hooks/') || file.endsWith('collapse/useCanvasCollapse.ts'))

  it('has no useState or useReducer in hooks/ or useCanvasCollapse.ts but the allow-list', () => {
    expect(trackedFiles.length).toBeGreaterThan(80)

    const offenders = trackedFiles
      .filter(file => !(file.slice(CANVAS_DIR.length) in STATE_ALLOW_LIST))
      .flatMap(file => stateHookCalls(file, readFileSync(file, 'utf8')))

    expect(offenders).toEqual([])
  })

  it('keeps every allow-list entry honest: each names a file that still holds state', () => {
    for (const name of Object.keys(STATE_ALLOW_LIST)) {
      const file = `${CANVAS_DIR}${name}`
      expect(trackedFiles, name).toContain(file)
      expect(stateHookCalls(file, readFileSync(file, 'utf8')).length, name).toBeGreaterThan(0)
    }
  })

  it('names at most three exceptions, and a reason for each', () => {
    expect(Object.keys(STATE_ALLOW_LIST).length).toBeLessThanOrEqual(3)
    for (const reason of Object.values(STATE_ALLOW_LIST)) {
      expect(reason.length).toBeGreaterThan(20)
    }
  })

  describe('the check itself', () => {
    it.each([
      ['finds a bare useState', "import { useState } from 'react'\nuseState(0)"],
      ['finds React.useState', "import React from 'react'\nReact.useState(0)"],
      ['finds useReducer', "import { useReducer } from 'react'\nuseReducer(r, 0)"],
      ['finds a renamed import of useState', "import { useState as useS } from 'react'\nuseS(0)"],
      [
        'finds a renamed import of useReducer',
        "import { useReducer as useR } from 'react'\nuseR(r, 0)",
      ],
      [
        'finds a destructuring out of React',
        "import React from 'react'\nconst { useState: u } = React\nu(0)",
      ],
      [
        'finds a destructuring out of a namespace',
        "import * as R from 'react'\nconst { useReducer } = R",
      ],
      ['finds a re-export of useState', "export { useState as makeState } from 'react'"],
      ['finds a re-export of useReducer', "export { useReducer } from 'react'"],
    ])('%s', (_name, code) => {
      expect(stateHookCalls('x.tsx', code).length).toBeGreaterThan(0)
    })

    it.each([
      ['ignores a ref', "import { useRef } from 'react'\nuseRef(0)"],
      ['ignores another module that exports the name', "import { useState } from './mine'"],
      ['ignores a destructuring of other names', 'const { current } = ref\nconst { a: b } = c'],
    ])('%s', (_name, code) => {
      expect(stateHookCalls('x.tsx', code)).toHaveLength(0)
    })
  })
})
