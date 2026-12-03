import type { Terminal } from '@xterm/xterm'
import type { FitAddon } from '@xterm/addon-fit'
import { peekCachedTerminalScreenState } from './screenStateCache'
import {
  getTerminalGeometryFailureRecord,
  type TerminalGeometryFailureRecord,
} from './terminalGeometryCoordinator'
import {
  clearPendingDetachedTerminalRendererReadForTests,
  hasPendingDetachedTerminalRendererReadForTests,
  simulateDetachedTerminalRendererReadOnceForTests,
} from './renderServiceSafety'
import {
  observeTerminalWritesForTest,
  readTerminalEmulationStateForTest,
  readTerminalWritesForTest,
  type TerminalEmulationTestProjection,
  type TerminalWriteTestRecord,
  readTerminalBufferTextForTest,
  readTerminalRenderMetricsForTest,
  simulateRendererDevicePixelRatioChangeForTest,
  type TerminalBufferTextTestProjection,
  type TerminalRendererDprTestProjection,
  type TerminalRenderMetricsTestProjection,
} from './terminalRenderTestProbe'

type TerminalSelectionHandle = Pick<
  Terminal,
  | 'clearSelection'
  | 'getSelection'
  | 'hasSelection'
  | 'selectAll'
  | 'cols'
  | 'rows'
  | 'element'
  | 'scrollToBottom'
>

type TerminalOptionsIntrospection = {
  options?: {
    fontSize?: unknown
    fontFamily?: unknown
    lineHeight?: unknown
    letterSpacing?: unknown
    allowTransparency?: unknown
    theme?: { background?: unknown }
  }
  __opencoveXtermSessionInstanceId?: unknown
}

type TerminalSelectionTestApi = {
  flushOutput: (nodeId: string) => Promise<void>
  getEmulationState: (nodeId: string) => TerminalEmulationTestProjection
  getOutputWrites: (nodeId: string) => TerminalWriteTestRecord[]
  clearSelection: (nodeId: string) => boolean
  simulateDetachedRendererOnce: (nodeId: string) => boolean
  hasPendingDetachedRendererRead: (nodeId: string) => boolean | null
  getCellCenter: (nodeId: string, col: number, row: number) => { x: number; y: number } | null
  getFontOptions: (nodeId: string) => {
    fontSize: number | null
    fontFamily: string | null
    lineHeight: number | null
    letterSpacing: number | null
  } | null
  getBufferText: (nodeId: string, marker: string) => TerminalBufferTextTestProjection | null
  getBackground: (
    nodeId: string,
  ) => { allowTransparency: boolean; background: string; instanceId: number | null } | null
  getProposedGeometry: (nodeId: string) => { cols: number; rows: number } | null
  getRenderMetrics: (nodeId: string) => TerminalRenderMetricsTestProjection | null
  simulateRendererDevicePixelRatioChange: (
    nodeId: string,
    nextDpr: number,
  ) => TerminalRendererDprTestProjection | null
  getSize: (nodeId: string) => { cols: number; rows: number } | null
  getGeometryFailure: (nodeId: string) => TerminalGeometryFailureRecord | null
  getRegisteredNodeIds: () => string[]
  getRuntimeSessionId: (nodeId: string) => string | null
  getViewportY: (nodeId: string) => number | null
  scrollToLine: (nodeId: string, line: number) => boolean
  setDisplayOptions: (
    nodeId: string,
    options: { fontSize?: number; lineHeight?: number; letterSpacing?: number },
  ) => boolean
  getCachedScreenStateSummary: (nodeId: string) => {
    sessionId: string
    serializedLength: number
    serializedHasFrameToken: boolean
  } | null
  emitBinaryInput: (nodeId: string, data: string) => boolean
  getSelection: (nodeId: string) => string | null
  hasSelection: (nodeId: string) => boolean
  scrollToBottom: (nodeId: string) => boolean
  selectAll: (nodeId: string) => boolean
}

declare global {
  interface Window {
    __opencoveTerminalSelectionTestApi?: TerminalSelectionTestApi
  }
}

const terminalHandles = new Map<string, TerminalSelectionHandle>()
const terminalSelectionHandleOwners = new Map<string, symbol>()
const terminalFitAddons = new Map<string, FitAddon>()
const terminalBinaryInputEmitters = new Map<string, (data: string) => boolean>()
const terminalRuntimeSessionIds = new Map<string, string>()
function normalizeFiniteOption(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}
function getTerminalSelectionTestApi(): TerminalSelectionTestApi | undefined {
  if (typeof window === 'undefined') {
    return undefined
  }

  if (!window.__opencoveTerminalSelectionTestApi) {
    window.__opencoveTerminalSelectionTestApi = {
      flushOutput: async nodeId => {
        const terminal = terminalHandles.get(nodeId) as Terminal | undefined
        if (terminal) {
          await new Promise<void>(resolve => terminal.write('', resolve))
        }
      },
      getEmulationState: nodeId => readTerminalEmulationStateForTest(terminalHandles.get(nodeId)),
      getOutputWrites: nodeId => readTerminalWritesForTest(terminalHandles.get(nodeId)),
      clearSelection: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return false
        }

        terminal.clearSelection()
        return true
      },
      simulateDetachedRendererOnce: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return false
        }

        simulateDetachedTerminalRendererReadOnceForTests(terminal as Terminal)
        return hasPendingDetachedTerminalRendererReadForTests(terminal as Terminal)
      },
      hasPendingDetachedRendererRead: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        return terminal
          ? hasPendingDetachedTerminalRendererReadForTests(terminal as Terminal)
          : null
      },
      getCellCenter: (nodeId, col, row) => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return null
        }

        const root = terminal.element
        if (!root) {
          return null
        }

        const screen = root.querySelector('.xterm-screen')
        if (!(screen instanceof HTMLElement)) {
          return null
        }

        const core = terminal as unknown as {
          _core?: {
            _renderService?: {
              dimensions?: {
                css?: {
                  cell?: { width?: number; height?: number }
                }
              }
            }
          }
        }

        const cellWidth = core._core?._renderService?.dimensions?.css?.cell?.width ?? 0
        const cellHeight = core._core?._renderService?.dimensions?.css?.cell?.height ?? 0

        if (!Number.isFinite(cellWidth) || cellWidth <= 0) {
          return null
        }

        if (!Number.isFinite(cellHeight) || cellHeight <= 0) {
          return null
        }

        const clampedCol = Math.min(Math.max(Math.round(col), 1), terminal.cols)
        const clampedRow = Math.min(Math.max(Math.round(row), 1), terminal.rows)

        const rect = screen.getBoundingClientRect()
        const scaleX =
          screen.offsetWidth > 0 && rect.width > 0 ? rect.width / screen.offsetWidth : 1
        const scaleY =
          screen.offsetHeight > 0 && rect.height > 0 ? rect.height / screen.offsetHeight : 1

        const style = window.getComputedStyle(screen)
        const leftPadding = Number.parseInt(style.getPropertyValue('padding-left'), 10) || 0
        const topPadding = Number.parseInt(style.getPropertyValue('padding-top'), 10) || 0

        return {
          x: rect.left + (leftPadding + (clampedCol - 0.5) * cellWidth) * scaleX,
          y: rect.top + (topPadding + (clampedRow - 0.5) * cellHeight) * scaleY,
        }
      },
      getFontOptions: nodeId => {
        const terminal = terminalHandles.get(nodeId) as unknown as TerminalOptionsIntrospection
        const options = terminal?.options
        if (!options) {
          return null
        }

        return {
          fontSize: normalizeFiniteOption(options.fontSize),
          fontFamily: typeof options.fontFamily === 'string' ? options.fontFamily : null,
          lineHeight: normalizeFiniteOption(options.lineHeight),
          letterSpacing: normalizeFiniteOption(options.letterSpacing),
        }
      },
      getBufferText: (nodeId, marker) => {
        return readTerminalBufferTextForTest(terminalHandles.get(nodeId), marker)
      },
      getProposedGeometry: nodeId => {
        const fitAddon = terminalFitAddons.get(nodeId)
        const proposed = fitAddon?.proposeDimensions()
        if (!proposed) {
          return null
        }

        return {
          cols: proposed.cols,
          rows: proposed.rows,
        }
      },
      getRenderMetrics: nodeId => {
        return readTerminalRenderMetricsForTest(terminalHandles.get(nodeId))
      },
      simulateRendererDevicePixelRatioChange: (nodeId, nextDpr) =>
        simulateRendererDevicePixelRatioChangeForTest(terminalHandles.get(nodeId), nextDpr),
      getBackground: nodeId => {
        const terminal = terminalHandles.get(nodeId) as unknown as TerminalOptionsIntrospection
        const options = terminal?.options
        if (!options) {
          return null
        }
        return {
          allowTransparency: options.allowTransparency === true,
          background: typeof options.theme?.background === 'string' ? options.theme.background : '',
          instanceId:
            typeof terminal.__opencoveXtermSessionInstanceId === 'number'
              ? terminal.__opencoveXtermSessionInstanceId
              : null,
        }
      },
      getSize: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return null
        }

        return {
          cols: terminal.cols,
          rows: terminal.rows,
        }
      },
      getGeometryFailure: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        return terminal ? getTerminalGeometryFailureRecord(terminal as Terminal) : null
      },
      getRegisteredNodeIds: () => [...terminalHandles.keys()],
      getRuntimeSessionId: nodeId => terminalRuntimeSessionIds.get(nodeId) ?? null,
      getViewportY: nodeId => {
        const terminal = terminalHandles.get(nodeId) as unknown as {
          buffer?: { active?: { viewportY?: unknown } }
        }
        const viewportY = terminal?.buffer?.active?.viewportY
        return typeof viewportY === 'number' && Number.isFinite(viewportY) ? viewportY : null
      },
      scrollToLine: (nodeId, line) => {
        const terminal = terminalHandles.get(nodeId) as unknown as
          | (TerminalSelectionHandle & {
              scrollToLine?: (line: number) => void
            })
          | undefined
        if (!terminal || typeof terminal.scrollToLine !== 'function') {
          return false
        }

        const nextLine = Math.max(0, Math.floor(line))
        terminal.scrollToLine(nextLine)
        return true
      },
      setDisplayOptions: (nodeId, options) => {
        const terminal = terminalHandles.get(nodeId) as unknown as TerminalOptionsIntrospection
        if (!terminal?.options) {
          return false
        }

        if (typeof options.fontSize === 'number' && Number.isFinite(options.fontSize)) {
          terminal.options.fontSize = options.fontSize
        }
        if (typeof options.lineHeight === 'number' && Number.isFinite(options.lineHeight)) {
          terminal.options.lineHeight = options.lineHeight
        }
        if (typeof options.letterSpacing === 'number' && Number.isFinite(options.letterSpacing)) {
          terminal.options.letterSpacing = options.letterSpacing
        }

        return true
      },
      getCachedScreenStateSummary: nodeId => {
        const cached = peekCachedTerminalScreenState(nodeId)
        if (!cached) {
          return null
        }

        return {
          sessionId: cached.sessionId,
          serializedLength: cached.serialized.length,
          serializedHasFrameToken: cached.serialized.includes('FRAME_29999_TOKEN'),
        }
      },
      emitBinaryInput: (nodeId, data) => {
        const testEmitter = terminalBinaryInputEmitters.get(nodeId)
        if (testEmitter) {
          return testEmitter(data)
        }

        const terminal = terminalHandles.get(nodeId) as unknown as {
          element?: HTMLElement | null
          _core?: { coreService?: { triggerBinaryEvent?: (payload: string) => void } }
        }
        const coreService = terminal?._core?.coreService
        if (!coreService || typeof coreService.triggerBinaryEvent !== 'function') {
          return false
        }

        const interactionTarget = terminal.element?.parentElement ?? terminal.element ?? null
        interactionTarget?.dispatchEvent(
          new MouseEvent('mousedown', {
            bubbles: true,
            cancelable: true,
          }),
        )
        coreService.triggerBinaryEvent(data)
        return true
      },
      getSelection: nodeId => terminalHandles.get(nodeId)?.getSelection() ?? null,
      hasSelection: nodeId => terminalHandles.get(nodeId)?.hasSelection() ?? false,
      scrollToBottom: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return false
        }

        terminal.scrollToBottom()
        return true
      },
      selectAll: nodeId => {
        const terminal = terminalHandles.get(nodeId)
        if (!terminal) {
          return false
        }

        terminal.selectAll()
        return true
      },
    }
  }

  return window.__opencoveTerminalSelectionTestApi
}

export function registerTerminalSelectionTestHandle(
  nodeId: string,
  terminal: TerminalSelectionHandle,
  fitAddon?: FitAddon,
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined
  }

  getTerminalSelectionTestApi()
  const owner = Symbol(nodeId)
  terminalSelectionHandleOwners.set(nodeId, owner)
  terminalHandles.set(nodeId, terminal)
  const stopWriteCapture = observeTerminalWritesForTest(terminal)
  if (fitAddon) {
    terminalFitAddons.set(nodeId, fitAddon)
  }

  return () => {
    stopWriteCapture()
    if (terminalSelectionHandleOwners.get(nodeId) !== owner) {
      return
    }
    clearPendingDetachedTerminalRendererReadForTests(terminal as Terminal)
    terminalSelectionHandleOwners.delete(nodeId)
    terminalHandles.delete(nodeId)
    terminalFitAddons.delete(nodeId)
  }
}

export function registerTerminalBinaryInputTestHandle(
  nodeId: string,
  emitBinaryInput: (data: string) => boolean,
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined
  }

  getTerminalSelectionTestApi()
  terminalBinaryInputEmitters.set(nodeId, emitBinaryInput)

  return () => {
    if (terminalBinaryInputEmitters.get(nodeId) === emitBinaryInput) {
      terminalBinaryInputEmitters.delete(nodeId)
    }
  }
}

export function registerTerminalRuntimeSessionTestHandle(
  nodeId: string,
  sessionId: string,
): () => void {
  if (typeof window === 'undefined') {
    return () => undefined
  }

  getTerminalSelectionTestApi()
  terminalRuntimeSessionIds.set(nodeId, sessionId)

  return () => {
    if (terminalRuntimeSessionIds.get(nodeId) === sessionId) {
      terminalRuntimeSessionIds.delete(nodeId)
    }
  }
}

export function registerTerminalRuntimeTestHandles({
  enabled,
  nodeId,
  sessionId,
  emitBinaryInput,
}: {
  enabled: boolean
  nodeId: string
  sessionId: string
  emitBinaryInput: (data: string) => boolean
}): () => void {
  if (!enabled) {
    return () => undefined
  }

  const disposeBinaryInput = registerTerminalBinaryInputTestHandle(nodeId, emitBinaryInput)
  const disposeRuntimeSession = registerTerminalRuntimeSessionTestHandle(nodeId, sessionId)

  return () => {
    disposeBinaryInput()
    disposeRuntimeSession()
  }
}
