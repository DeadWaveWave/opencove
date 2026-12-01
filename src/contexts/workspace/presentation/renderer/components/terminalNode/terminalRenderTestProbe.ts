import type { Terminal } from '@xterm/xterm'

export type TerminalEmulationTestProjection = {
  bufferKind: 'normal' | 'alternate' | null
  bracketedPasteMode: boolean | null
  applicationCursorKeysMode: boolean | null
  applicationKeypadMode: boolean | null
  sendFocusMode: boolean | null
  originMode: boolean | null
  wraparoundMode: boolean | null
  mouseTrackingMode: string | null
  mouseEncoding: string | null
  cursorVisible: boolean | null
}

export function readTerminalEmulationStateForTest(value: unknown): TerminalEmulationTestProjection {
  const terminal = value as Partial<Pick<Terminal, 'buffer' | 'modes'>> & {
    _core?: {
      coreService?: { isCursorHidden?: boolean }
      coreMouseService?: { activeEncoding?: string }
    }
  }
  const type = terminal?.buffer?.active?.type
  const hidden = terminal?._core?.coreService?.isCursorHidden
  return {
    bufferKind: type === 'normal' || type === 'alternate' ? type : null,
    bracketedPasteMode: terminal?.modes?.bracketedPasteMode ?? null,
    applicationCursorKeysMode: terminal?.modes?.applicationCursorKeysMode ?? null,
    applicationKeypadMode: terminal?.modes?.applicationKeypadMode ?? null,
    sendFocusMode: terminal?.modes?.sendFocusMode ?? null,
    originMode: terminal?.modes?.originMode ?? null,
    wraparoundMode: terminal?.modes?.wraparoundMode ?? null,
    mouseTrackingMode: terminal?.modes?.mouseTrackingMode ?? null,
    mouseEncoding: terminal?._core?.coreMouseService?.activeEncoding ?? null,
    cursorVisible: typeof hidden === 'boolean' ? !hidden : null,
  }
}

export type TerminalWriteTestRecord = {
  at: number
  data: string
  containsRIS: boolean
  truncated: boolean
}
const writeCaptures = new WeakMap<
  object,
  {
    records: TerminalWriteTestRecord[]
    owners: Set<symbol>
    restore: () => void
  }
>()

// Installed only by the enabled terminal test API. Observe the exact renderer write
// (including local RIS), without changing its bytes, callback, or parser ordering.
export function observeTerminalWritesForTest(value: unknown): () => void {
  const terminal = value as Pick<Terminal, 'write'>
  if (typeof terminal?.write !== 'function') {
    return () => undefined
  }
  const owner = Symbol('write-capture')
  const existing = writeCaptures.get(terminal)
  if (existing) {
    existing.owners.add(owner)
  } else {
    const original = terminal.write
    const records: TerminalWriteTestRecord[] = []
    let chars = 0
    const wrapped: Terminal['write'] = function (data, callback) {
      const text = typeof data === 'string' ? data : new TextDecoder().decode(data)
      // Bound capture to 256k UTF-16 characters, including any oversized single write.
      const captured = text.slice(-256_000)
      records.push({
        at: Date.now(),
        data: captured,
        containsRIS: text.includes('\x1bc'),
        truncated: text !== captured,
      })
      chars += captured.length
      while (chars > 256_000 || records.length > 256) {
        chars -= records.shift()!.data.length
      }
      original.call(terminal, data, callback)
    }
    terminal.write = wrapped
    writeCaptures.set(terminal, {
      records,
      owners: new Set([owner]),
      restore: () => {
        if (terminal.write === wrapped) {
          terminal.write = original
        }
      },
    })
  }
  return () => {
    const capture = writeCaptures.get(terminal)
    if (capture?.owners.delete(owner) && capture.owners.size === 0) {
      capture.restore()
      writeCaptures.delete(terminal)
    }
  }
}

export function readTerminalWritesForTest(value: object | undefined): TerminalWriteTestRecord[] {
  return value ? [...(writeCaptures.get(value)?.records ?? [])] : []
}

export type TerminalRenderMetricsTestProjection = {
  rendererConstructorName: string | null
  rendererDomRowElementCount: number | null
  rendererHasDomRowContainer: boolean | null
  rendererHasDomRowFactory: boolean | null
  rendererHasWebglCanvas: boolean | null
  rendererStructuralKind: 'dom' | 'webgl' | 'unknown' | null
  renderRowCount: number | null
  renderServicePaused: boolean | null
  renderServiceNeedsFullRefresh: boolean | null
  effectiveDpr: number | null
  deviceCanvasWidth: number | null
  deviceCanvasHeight: number | null
  cssCanvasWidth: number | null
  cssCanvasHeight: number | null
  cssCellWidth: number | null
  cssCellHeight: number | null
  baseY: number | null
  viewportY: number | null
  isUserScrolling: boolean | null
  dprDecision: string | null
  hookAtBottom: boolean | null
  hookViewportY: number | null
  hookBaseY: number | null
  instanceId: number | null
}

export type TerminalBufferTextTestProjection = {
  bufferLength: number
  markerAbsoluteLine: number | null
  viewportLines: Array<string | null>
  viewportWrapped: Array<boolean | null>
}

export type TerminalRendererDprTestProjection = {
  devicePixelRatio: number
  rasterScale: number
}

type TerminalRendererIntrospection = {
  _canvas?: unknown
  constructor?: { name?: unknown }
  _coreBrowserService?: Record<string, unknown>
  _devicePixelRatio?: unknown
  _gl?: unknown
  _rasterScale?: unknown
  _rowContainer?: {
    classList?: { contains?: (className: string) => boolean }
  }
  _rowElements?: unknown
  _rowFactory?: unknown
  handleDevicePixelRatioChange?: () => void
}

type TerminalRenderIntrospection = {
  rows?: unknown
  buffer?: {
    active?: {
      baseY?: unknown
      getLine?: (line: number) =>
        | {
            isWrapped?: boolean
            translateToString?: (trimRight?: boolean) => string
          }
        | undefined
      length?: unknown
      viewportY?: unknown
    }
  }
  _core?: {
    _bufferService?: { isUserScrolling?: unknown }
    _coreBrowserService?: { dpr?: unknown }
    _renderService?: {
      _isPaused?: unknown
      _needsFullRefresh?: unknown
      _rowCount?: unknown
      dimensions?: {
        device?: { canvas?: { width?: number; height?: number } }
        css?: {
          canvas?: { width?: number; height?: number }
          cell?: { width?: number; height?: number }
        }
      }
      _renderer?: {
        value?: TerminalRendererIntrospection
      }
    }
  }
  __opencoveDprDebug?: {
    lastDecision?: unknown
    hookAtBottom?: unknown
    hookViewportY?: unknown
    hookBaseY?: unknown
  }
  __opencoveXtermSessionInstanceId?: number
}

function finiteNumberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readRendererStructuralKind(
  renderer: TerminalRendererIntrospection | undefined,
): 'dom' | 'webgl' | 'unknown' | null {
  if (!renderer) {
    return null
  }

  const rowContainerHasDomClass =
    renderer._rowContainer?.classList?.contains?.('xterm-rows') === true
  if (
    rowContainerHasDomClass &&
    Array.isArray(renderer._rowElements) &&
    Boolean(renderer._rowFactory)
  ) {
    return 'dom'
  }

  if (renderer._canvas && renderer._gl) {
    return 'webgl'
  }

  return 'unknown'
}

export function readTerminalRenderMetricsForTest(
  value: unknown,
): TerminalRenderMetricsTestProjection | null {
  const terminal = value as TerminalRenderIntrospection | undefined
  const renderService = terminal?._core?._renderService
  const dimensions = renderService?.dimensions
  if (!terminal || !dimensions) {
    return null
  }

  const deviceCanvas = dimensions.device?.canvas
  const cssCanvas = dimensions.css?.canvas
  const cssCell = dimensions.css?.cell
  const dprDebug = terminal.__opencoveDprDebug
  const renderer = renderService?._renderer?.value
  const rendererConstructorName = renderer?.constructor?.name
  const rendererDomRowElementCount = Array.isArray(renderer?._rowElements)
    ? renderer._rowElements.length
    : null
  return {
    rendererConstructorName:
      typeof rendererConstructorName === 'string' ? rendererConstructorName : null,
    rendererDomRowElementCount,
    rendererHasDomRowContainer: renderer
      ? renderer._rowContainer?.classList?.contains?.('xterm-rows') === true
      : null,
    rendererHasDomRowFactory: renderer ? Boolean(renderer._rowFactory) : null,
    rendererHasWebglCanvas: renderer ? Boolean(renderer._canvas && renderer._gl) : null,
    rendererStructuralKind: readRendererStructuralKind(renderer),
    renderRowCount: finiteNumberOrNull(renderService?._rowCount),
    renderServicePaused:
      typeof renderService?._isPaused === 'boolean' ? renderService._isPaused : null,
    renderServiceNeedsFullRefresh:
      typeof renderService?._needsFullRefresh === 'boolean'
        ? renderService._needsFullRefresh
        : null,
    effectiveDpr: finiteNumberOrNull(terminal._core?._coreBrowserService?.dpr),
    deviceCanvasWidth: finiteNumberOrNull(deviceCanvas?.width),
    deviceCanvasHeight: finiteNumberOrNull(deviceCanvas?.height),
    cssCanvasWidth: finiteNumberOrNull(cssCanvas?.width),
    cssCanvasHeight: finiteNumberOrNull(cssCanvas?.height),
    cssCellWidth: finiteNumberOrNull(cssCell?.width),
    cssCellHeight: finiteNumberOrNull(cssCell?.height),
    baseY: finiteNumberOrNull(terminal.buffer?.active?.baseY),
    viewportY: finiteNumberOrNull(terminal.buffer?.active?.viewportY),
    isUserScrolling:
      typeof terminal._core?._bufferService?.isUserScrolling === 'boolean'
        ? terminal._core._bufferService.isUserScrolling
        : null,
    dprDecision: typeof dprDebug?.lastDecision === 'string' ? dprDebug.lastDecision : null,
    hookAtBottom: typeof dprDebug?.hookAtBottom === 'boolean' ? dprDebug.hookAtBottom : null,
    hookViewportY: finiteNumberOrNull(dprDebug?.hookViewportY),
    hookBaseY: finiteNumberOrNull(dprDebug?.hookBaseY),
    instanceId: finiteNumberOrNull(terminal.__opencoveXtermSessionInstanceId),
  }
}

export function readTerminalBufferTextForTest(
  value: unknown,
  marker: string,
): TerminalBufferTextTestProjection | null {
  const terminal = value as TerminalRenderIntrospection | undefined
  const buffer = terminal?.buffer?.active
  const viewportY = finiteNumberOrNull(buffer?.viewportY)
  const bufferLength = finiteNumberOrNull(buffer?.length)
  const viewportLineCount = finiteNumberOrNull(terminal?.rows)
  if (
    !buffer?.getLine ||
    viewportY === null ||
    bufferLength === null ||
    viewportLineCount === null
  ) {
    return null
  }

  const readLine = (line: number, trimRight = true): string | null => {
    const bufferLine = buffer.getLine?.(line)
    const translateToString = bufferLine?.translateToString
    return typeof translateToString === 'function'
      ? translateToString.call(bufferLine, trimRight)
      : null
  }
  const viewportLines = Array.from({ length: viewportLineCount }, (_, index) =>
    readLine(viewportY + index),
  )
  // Search logical lines, so a marker that a soft wrap splits across rows is still found;
  // it is reported by the row where it starts.
  let markerAbsoluteLine: number | null = null
  for (let start = 0; start < bufferLength && markerAbsoluteLine === null; ) {
    const rows = [readLine(start, false) ?? '']
    while (start + rows.length < bufferLength && buffer.getLine?.(start + rows.length)?.isWrapped) {
      rows.push(readLine(start + rows.length, false) ?? '')
    }
    const offset = rows.join('').indexOf(marker)
    if (offset >= 0) {
      let row = 0
      for (let consumed = rows[0]!.length; consumed <= offset; consumed += rows[row]!.length) {
        row += 1
      }
      markerAbsoluteLine = start + row
    }
    start += rows.length
  }

  return {
    bufferLength,
    markerAbsoluteLine,
    viewportLines,
    viewportWrapped: Array.from(
      { length: viewportLineCount },
      (_, index) => buffer.getLine?.(viewportY + index)?.isWrapped ?? null,
    ),
  }
}

export function simulateRendererDevicePixelRatioChangeForTest(
  value: unknown,
  nextDpr: number,
): TerminalRendererDprTestProjection | null {
  const terminal = value as TerminalRenderIntrospection | undefined
  const renderer = terminal?._core?._renderService?._renderer?.value
  const browserService = renderer?._coreBrowserService
  if (
    !renderer ||
    !browserService ||
    typeof renderer.handleDevicePixelRatioChange !== 'function' ||
    !Number.isFinite(nextDpr) ||
    nextDpr <= 0
  ) {
    return null
  }

  const originalDprDescriptor = Object.getOwnPropertyDescriptor(browserService, 'dpr')
  try {
    Object.defineProperty(browserService, 'dpr', {
      configurable: true,
      value: nextDpr,
    })
    renderer.handleDevicePixelRatioChange()
    const devicePixelRatio = finiteNumberOrNull(renderer._devicePixelRatio)
    const rasterScale = finiteNumberOrNull(renderer._rasterScale)
    return devicePixelRatio === null || rasterScale === null
      ? null
      : { devicePixelRatio, rasterScale }
  } finally {
    if (originalDprDescriptor) {
      Object.defineProperty(browserService, 'dpr', originalDprDescriptor)
    } else {
      delete browserService.dpr
    }
    renderer.handleDevicePixelRatioChange()
  }
}
