import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import ts from 'typescript6'
import { describe, expect, it } from 'vitest'

const CANVAS_DIR = 'src/contexts/workspace/presentation/renderer/components/workspaceCanvas/'
const CAMERA_FILE = `${CANVAS_DIR}canvasCamera.ts`

// #821 item 5. A camera move that a callback starts after an await, a frame or a timer must do
// nothing unless its canvas session is still shown: the React Flow instance is shared by every
// workspace. `useCanvasCamera()` (canvasCamera.ts) is the one place that checks it, so a move goes
// through it. This spec reads every source file and fails on a camera call that does not, unless the
// file is on the list below. The list may only shrink: a file whose raw calls are gone must be
// removed from it (the second row), and a new late camera move is routed through the camera
// instead of added here.
const CAMERA_CALLS = new Set([
  'setViewport',
  'setCenter',
  'fitView',
  'fitBounds',
  'zoomTo',
  'zoomIn',
  'zoomOut',
  'focusNodeInViewport',
  'fitCanvasPresentation',
  'centerFlowPositionInViewportPreservingZoom',
])
const HELPERS_OF_CAMERA = new Set([
  'focusNodeInViewport',
  'fitCanvasPresentation',
  'centerFlowPositionInViewportPreservingZoom',
])

const ALLOWED_RAW_CAMERA_CALLS: Record<string, string> = {
  'src/app/renderer/shell/components/SpaceArchiveReplayCanvas.tsx':
    'a separate React Flow instance (the replay window), not the workspace camera',
  'src/app/renderer/shell/components/useSpaceArchiveReplayWheelGestures.ts':
    'a separate React Flow instance (the replay window), driven by the user wheel',
  [`${CANVAS_DIR}helpers.ts`]:
    'defines focusNodeInViewport over the instance its caller passes; a caller in the canvas passes the guarded camera or is on this list',
  [`${CANVAS_DIR}collapse/fitCanvasPresentation.ts`]:
    'defines the fit over the instance its caller passes; a caller in the canvas passes the guarded camera or is on this list',
  [`${CANVAS_DIR}hooks/useTrackpadGestures.ts`]:
    'the user wheel and pinch of the shown canvas, from its own listeners',
  [`${CANVAS_DIR}hooks/useViewportNavigation.ts`]:
    'layout effects inside the canvas lifetime: the entry, the focus request and the cleanup that stops the transition',
  [`${CANVAS_DIR}hooks/useFocusTargetZoomPreview.ts`]:
    'layout effects inside the canvas lifetime, restored by their own cleanup',
  [`${CANVAS_DIR}view/WorkspaceCanvasBackground.tsx`]: 'the test-only zoom action',
  [`${CANVAS_DIR}view/WorkspaceCanvasHud.tsx`]: 'a click handler of the shown canvas, no await',
  [`${CANVAS_DIR}view/WorkspaceMinimapDock.tsx`]: 'a click handler of the shown canvas, no await',
  [`${CANVAS_DIR}view/WorkspaceEdgeBeacons.tsx`]: 'a click handler of the shown canvas, no await',
  [`${CANVAS_DIR}collapse/WorkspaceCanvasControls.tsx`]:
    'a click handler of the shown canvas, no await',
  [`${CANVAS_DIR}collapse/useCanvasCollapse.ts`]:
    'reveal after a click or a shortcut of the shown canvas, synchronous',
  [`${CANVAS_DIR}hooks/useInteractions.nodeClick.ts`]:
    'a click handler of the shown canvas, no await',
  [`${CANVAS_DIR}hooks/useCanvasShortcutActions.ts`]:
    'a shortcut handler of the shown canvas, synchronous',
  [`${CANVAS_DIR}hooks/useCanvasFocusForInteraction.ts`]:
    'focus for a pointer or key interaction of the shown canvas, synchronous',
  [`${CANVAS_DIR}hooks/useCreatedNodeFocus.ts`]:
    'a layout effect of the canvas, whose pending focus lives in the per-workspace store (#808)',
}

function sourceFiles(): string[] {
  const files = execFileSync('git', ['ls-files', 'src'], { encoding: 'utf8' })
    .split('\n')
    .filter(file => /\.tsx?$/.test(file) && !/\.(spec|test)\./.test(file) && file !== CAMERA_FILE)
  expect(files.length).toBeGreaterThan(1000)
  return files
}

function calleeName(expression: ts.Expression): string | null {
  if (ts.isIdentifier(expression)) {
    return expression.text
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text
  }
  return null
}

/** The names bound from `useCanvasCamera(...)`: `const camera = ...`, or a destructuring of it. */
function cameraBindings(source: ts.SourceFile): Set<string> {
  const names = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      ts.isVariableDeclaration(node) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'useCanvasCamera'
    ) {
      if (ts.isIdentifier(node.name)) {
        names.add(node.name.text)
      } else if (ts.isObjectBindingPattern(node.name)) {
        for (const element of node.name.elements) {
          if (ts.isIdentifier(element.name)) {
            names.add(element.name.text)
          }
        }
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return names
}

const CAMERA_PATTERN =
  /\b(setViewport|setCenter|fitView|fitBounds|zoomTo|zoomIn|zoomOut|focusNodeInViewport|fitCanvasPresentation|centerFlowPositionInViewportPreservingZoom)\b/

/**
 * The uses of a camera method in a source text that do not go through a camera from
 * `useCanvasCamera`: a call, but also a read of the method that is not called there (an alias, a
 * callback argument), an element access with a literal name, and a destructuring of it.
 */
function rawCameraUses(file: string, text: string): string[] {
  if (!CAMERA_PATTERN.test(text) && !/\[\s*['"`]/.test(text)) {
    return []
  }
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true)
  const cameras = cameraBindings(source)
  const found: string[] = []
  const report = (node: ts.Node, name: string): void => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart())
    found.push(`${file}:${line + 1} ${name}`)
  }
  const isCamera = (expression: ts.Expression): boolean =>
    ts.isIdentifier(expression) && cameras.has(expression.text)
  const visit = (node: ts.Node): void => {
    // `x.setViewport`, called or not.
    if (
      ts.isPropertyAccessExpression(node) &&
      CAMERA_CALLS.has(node.name.text) &&
      !isCamera(node.expression)
    ) {
      report(node, node.name.text)
    }
    // `x['setViewport']`
    if (
      ts.isElementAccessExpression(node) &&
      (ts.isStringLiteral(node.argumentExpression) ||
        ts.isNoSubstitutionTemplateLiteral(node.argumentExpression)) &&
      CAMERA_CALLS.has(node.argumentExpression.text) &&
      !isCamera(node.expression)
    ) {
      report(node, node.argumentExpression.text)
    }
    // `const { zoomTo } = x`
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      !(node.initializer && isCamera(node.initializer))
    ) {
      for (const element of node.name.elements) {
        const name = (element.propertyName ?? element.name).getText(source)
        if (CAMERA_CALLS.has(name)) {
          report(element, name)
        }
      }
    }
    // `focusNodeInViewport(x, ...)`: the helpers take the instance as their first argument.
    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression)
      const firstArgument = node.arguments[0]
      if (
        name !== null &&
        ts.isIdentifier(node.expression) &&
        HELPERS_OF_CAMERA.has(name) &&
        !(firstArgument !== undefined && isCamera(firstArgument))
      ) {
        report(node, name)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return found
}

/** The camera uses of a file that do not go through a camera from `useCanvasCamera`. */
function rawCameraCalls(file: string): string[] {
  return rawCameraUses(file, readFileSync(file, 'utf8'))
}

describe('camera confinement (#821 item 5)', () => {
  it('only the guarded camera and the listed files call the camera', () => {
    const offenders = sourceFiles()
      .filter(file => !(file in ALLOWED_RAW_CAMERA_CALLS))
      .flatMap(rawCameraCalls)

    expect(offenders).toEqual([])
  })

  it('the list holds only files that still make a raw camera call, and each says why', () => {
    const stale = Object.keys(ALLOWED_RAW_CAMERA_CALLS).filter(
      file => rawCameraCalls(file).length === 0,
    )

    expect(stale).toEqual([])
    for (const [file, reason] of Object.entries(ALLOWED_RAW_CAMERA_CALLS)) {
      expect(reason.length, file).toBeGreaterThan(15)
    }
  })

  it('the camera checks that its canvas is shown before every move it forwards', () => {
    const source = readFileSync(CAMERA_FILE, 'utf8')

    expect(source).toMatch(/useCanvasShown\(\)/)
    // Five methods and the window focus, each behind the same guard function: a new method is
    // added here with its guard, and a guard cannot be dropped without this count moving.
    expect(source.match(/\bshown\(\)/g) ?? []).toHaveLength(6)
  })
})

describe('the scanner', () => {
  const FLAGGED: Array<[string, string]> = [
    ['a call', 'rf.setViewport({ x: 0, y: 0, zoom: 1 })'],
    ['an alias that is called later', 'const z = rf.zoomTo\nz(1)'],
    ['an alias passed on', 'schedule(rf.fitView)'],
    ['an element access', "rf['zoomOut']()"],
    ['an element access with a template', 'rf[`zoomIn`]()'],
    ['a destructuring', 'const { setCenter } = rf'],
    ['a destructuring that renames', 'const { fitBounds: fit } = rf'],
    ['a helper over a raw instance', 'focusNodeInViewport(rf, node)'],
  ]
  const ALLOWED: Array<[string, string]> = [
    ['a call on the camera', 'const camera = useCanvasCamera(rf)\ncamera.setViewport(v)'],
    ['an alias of a camera method', 'const camera = useCanvasCamera(rf)\nconst z = camera.zoomTo'],
    [
      'a destructuring of the camera',
      'const camera = useCanvasCamera(rf)\nconst { fitView } = camera',
    ],
    [
      'a helper over the camera',
      'const camera = useCanvasCamera(rf)\nfocusNodeInViewport(camera, node)',
    ],
    ['an element access of something else', "table['name']"],
  ]

  it.each(FLAGGED)('flags %s', (_name, code) => {
    expect(rawCameraUses('probe.ts', code)).toHaveLength(1)
  })

  it.each(ALLOWED)('allows %s', (_name, code) => {
    expect(rawCameraUses('probe.ts', code)).toEqual([])
  })
})
