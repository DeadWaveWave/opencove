import { FitAddon } from '@xterm/addon-fit'
import { LigaturesAddon } from '@xterm/addon-ligatures'
import { SearchAddon } from '@xterm/addon-search'
import { SerializeAddon } from '@xterm/addon-serialize'
import { Terminal } from '@xterm/xterm'
import type { AgentProvider } from '@contexts/settings/domain/agentSettings'
import type { TerminalDiagnosticsLogInput, TerminalWindowsPty } from '@shared/contracts/dto'
import {
  activateTerminalParserAddons,
  createTerminalParserOptions,
} from '@shared/terminal/xtermParser'
import { withTerminalBackgroundTransparency } from './terminalBackgroundTransparency'
import { DEFAULT_TERMINAL_FONT_FAMILY } from './constants'
import { installTerminalLinks } from './links/installTerminalLinks'
import { observeTerminalScreen } from './terminalScreenDigest'
import { registerTerminalSelectionTestHandle } from './testHarness'
import { patchXtermMouseServiceWithRetry } from './patchXtermMouseService'
import { registerTerminalHitTargetCursorScope } from './hitTargetCursorScope'
import { registerWebglCanvasTransformCleanupMutationObserver } from './registerWebglCanvasTransformCleanupMutationObserver'
import {
  activatePreferredTerminalRenderer,
  type ActiveTerminalRenderer,
  type PreferredTerminalRendererMode,
} from './preferredRenderer'
import { registerTerminalDiagnostics } from './registerDiagnostics'
import { installTerminalEffectiveDevicePixelRatioController } from './effectiveDevicePixelRatio'
import { installFitAddonDetachedRendererGuard } from './renderServiceSafety'
import { resolveTerminalMinimumContrast, type TerminalThemeMode } from './theme'
import {
  getOrCreateTerminalAppearanceOwner,
  publishTerminalAppearanceSnapshot,
  resolveDesiredTerminalAppearanceValue,
} from './terminalAppearance'
import {
  notifyTerminalDisplayMeasurementHandlesChanged,
  registerTerminalDisplayMeasurementHandle,
} from '@shared/runtime/terminalDisplayMeasurementRegistry'
import {
  installTerminalRasterScaleController,
  type TerminalRasterScaleController,
  type TerminalRasterScaleResolver,
} from './terminalRasterScaleController'

type TerminalDiagnosticsHandle = ReturnType<typeof registerTerminalDiagnostics>
let nextXtermSessionInstanceId = 1
const XTERM_SCROLLBAR_GUTTER_WIDTH = 10

export interface XtermSession {
  terminal: Terminal
  fitAddon: FitAddon
  serializeAddon: SerializeAddon
  renderer: ActiveTerminalRenderer
  diagnostics: TerminalDiagnosticsHandle
  disposePlaceholderHandoffInputCapture?: () => void
  setViewportZoom: (viewportZoom: number) => void
  setViewportInteractionActive: (active: boolean) => void
  dispose: () => void
}

export function createMountedXtermSession({
  nodeId,
  ownerId,
  sessionIdForDiagnostics,
  nodeKindForDiagnostics,
  titleForDiagnostics,
  terminalProvider,
  terminalThemeMode,
  isTestEnvironment,
  container,
  initialDimensions,
  windowsPty,
  cursorBlink,
  disableStdin,
  fontSize,
  fontFamily,
  transparentBackground = false,
  lineHeight = 1,
  letterSpacing = 0,
  bindSearchAddonToFind,
  syncTerminalSize,
  diagnosticsEnabled,
  logTerminalDiagnostics,
  onRendererKindResolved,
  onRendererIssue,
  preferredRendererMode = 'auto',
  scheduleWebglCanvasTransformCleanup,
  initialViewportZoom = 1,
  resolveRasterScale,
}: {
  nodeId: string
  ownerId: string
  sessionIdForDiagnostics: string
  nodeKindForDiagnostics: 'terminal' | 'agent'
  titleForDiagnostics: string
  terminalProvider: AgentProvider | null
  terminalThemeMode: TerminalThemeMode
  isTestEnvironment: boolean
  container: HTMLDivElement | null
  initialDimensions: { cols: number; rows: number } | null
  windowsPty: TerminalWindowsPty | null
  cursorBlink: boolean
  disableStdin: boolean
  fontSize: number
  fontFamily: string | null
  /** Draw text on the window's reading plate; fixed for the instance's lifetime. */
  transparentBackground?: boolean
  lineHeight?: number
  letterSpacing?: number
  bindSearchAddonToFind: (addon: SearchAddon) => () => void
  syncTerminalSize: () => void
  diagnosticsEnabled: boolean
  logTerminalDiagnostics: (payload: TerminalDiagnosticsLogInput) => void
  onRendererKindResolved?: (kind: ActiveTerminalRenderer['kind']) => void
  onRendererIssue?: (issue: { reason: 'context_loss'; forceDom: boolean }) => void
  preferredRendererMode?: PreferredTerminalRendererMode
  scheduleWebglCanvasTransformCleanup?: () => void
  initialViewportZoom?: number
  resolveRasterScale?: TerminalRasterScaleResolver
}): XtermSession {
  const initialThemeScope = container?.closest('.terminal-node') ?? container ?? null
  const initialAppearance = resolveDesiredTerminalAppearanceValue({
    terminalThemeMode,
    sourceScope: initialThemeScope,
  })

  const terminal = new Terminal({
    cursorBlink,
    ...(disableStdin ? { disableStdin: true } : {}),
    fontFamily: fontFamily ?? DEFAULT_TERMINAL_FONT_FAMILY,
    fontSize,
    lineHeight,
    letterSpacing,
    allowTransparency: transparentBackground,
    theme: withTerminalBackgroundTransparency(
      { ...initialAppearance.xtermTheme },
      transparentBackground,
    ),
    minimumContrastRatio: resolveTerminalMinimumContrast(initialAppearance.terminalScheme),
    ...createTerminalParserOptions({ windowsPty }),
    overviewRuler: { width: XTERM_SCROLLBAR_GUTTER_WIDTH },
    ...(initialDimensions ?? {}),
  })
  const initialAppearanceOwner = getOrCreateTerminalAppearanceOwner(terminal, initialAppearance, {
    initiallyApplied: true,
  })
  const fitAddon = new FitAddon()
  installFitAddonDetachedRendererGuard(fitAddon)
  const serializeAddon = new SerializeAddon()
  terminal.loadAddon(fitAddon)
  ;(
    terminal as Terminal & {
      __opencoveXtermSessionInstanceId?: number
    }
  ).__opencoveXtermSessionInstanceId = nextXtermSessionInstanceId++
  terminal.loadAddon(serializeAddon)
  try {
    activateTerminalParserAddons(terminal)
  } catch {
    // Degrade gracefully in environments without unicode11 support (e.g., test mocks)
  }

  let renderer: ActiveTerminalRenderer = {
    kind: 'dom',
    refresh: () => undefined,
    dispose: () => undefined,
    setRasterScale: () => undefined,
  }
  let rasterScaleController: TerminalRasterScaleController | null = null

  const disposeTerminalFind =
    typeof (terminal as unknown as { onWriteParsed?: unknown }).onWriteParsed === 'function'
      ? (() => {
          const searchAddon = new SearchAddon()
          terminal.loadAddon(searchAddon)
          return bindSearchAddonToFind(searchAddon)
        })()
      : () => undefined

  let disposeTerminalSelectionTestHandle: () => void = () => undefined
  let cancelMouseServicePatch: () => void = () => undefined
  let disposeTerminalHitTargetCursorScope: () => void = () => undefined
  let disposeWebglCanvasTransformCleanupObserver: () => void = () => undefined
  let disposeTerminalDisplayMeasurementHandle: () => void = () => undefined
  let disposeTerminalScreenObservation: () => void = () => undefined
  let disposeTerminalPointerFocus: () => void = () => undefined
  let disposeTerminalLinks: () => void = () => undefined
  let effectiveDprController = installTerminalEffectiveDevicePixelRatioController({
    terminal,
    initialViewportZoom,
    initialViewportInteractionActive: false,
  })

  if (container) {
    const initialAppearanceSnapshot = initialAppearanceOwner.getAppliedSnapshot()
    if (initialAppearanceSnapshot) {
      publishTerminalAppearanceSnapshot(container, initialAppearanceSnapshot)
    }
    terminal.open(container)
    const handleTerminalPointerDown = (event: PointerEvent): void => {
      if (event.button === 0) {
        terminal.focus()
      }
    }
    container.addEventListener('pointerdown', handleTerminalPointerDown, true)
    disposeTerminalPointerFocus = () => {
      container.removeEventListener('pointerdown', handleTerminalPointerDown, true)
    }
    effectiveDprController.dispose()
    effectiveDprController = installTerminalEffectiveDevicePixelRatioController({
      terminal,
      initialViewportZoom,
      initialViewportInteractionActive: false,
      onAfterApply: () => {
        scheduleWebglCanvasTransformCleanup?.()
      },
    })
    renderer = activatePreferredTerminalRenderer(terminal, terminalProvider, {
      preferredMode: preferredRendererMode,
      terminalKind: nodeKindForDiagnostics,
      onRendererKindChange: kind => {
        onRendererKindResolved?.(kind)
        notifyTerminalDisplayMeasurementHandlesChanged()
        scheduleWebglCanvasTransformCleanup?.()
      },
      onRendererIssue,
    })
    rasterScaleController = installTerminalRasterScaleController({
      terminal,
      target: renderer,
      initialViewportZoom,
      resolveRasterScale,
      onScaleChange: scale => {
        container.dataset.coveTerminalRasterScale = String(scale)
        scheduleWebglCanvasTransformCleanup?.()
      },
    })
    onRendererKindResolved?.(renderer.kind)
    try {
      const ligaturesAddon = new LigaturesAddon()
      terminal.loadAddon(ligaturesAddon)
    } catch {
      // Degrade gracefully in environments without ligatures support (e.g., test mocks)
    }
    if (typeof terminal.registerLinkProvider === 'function' && terminal.element) {
      disposeTerminalLinks = installTerminalLinks(terminal)
    }
    cancelMouseServicePatch = patchXtermMouseServiceWithRetry(terminal)
    disposeTerminalHitTargetCursorScope = registerTerminalHitTargetCursorScope({
      container,
      ownerId,
    })
    disposeWebglCanvasTransformCleanupObserver =
      registerWebglCanvasTransformCleanupMutationObserver({
        container,
        isWebglRenderer: () => renderer.kind === 'webgl',
        scheduleWebglCanvasTransformCleanup:
          scheduleWebglCanvasTransformCleanup ?? (() => undefined),
      })
    if (isTestEnvironment) {
      disposeTerminalSelectionTestHandle = registerTerminalSelectionTestHandle(
        nodeId,
        terminal,
        fitAddon,
      )
    }
    renderer.refresh()
    syncTerminalSize()
    disposeTerminalDisplayMeasurementHandle = registerTerminalDisplayMeasurementHandle(nodeId, {
      terminal,
      fitAddon,
      getRendererKind: () => renderer.kind,
    })
    disposeTerminalScreenObservation = observeTerminalScreen(nodeId, terminal)
    requestAnimationFrame(syncTerminalSize)
    scheduleWebglCanvasTransformCleanup?.()
  } else {
    onRendererKindResolved?.(renderer.kind)
  }

  const diagnostics = registerTerminalDiagnostics({
    enabled: diagnosticsEnabled,
    emit: logTerminalDiagnostics,
    nodeId,
    sessionId: sessionIdForDiagnostics,
    nodeKind: nodeKindForDiagnostics,
    title: titleForDiagnostics,
    terminal,
    container,
    rendererKind: renderer.kind,
    terminalThemeMode,
    windowsPty,
  })

  return {
    terminal,
    fitAddon,
    serializeAddon,
    renderer,
    diagnostics,
    disposePlaceholderHandoffInputCapture: undefined,
    setViewportZoom: viewportZoom => {
      effectiveDprController.setViewportZoom(viewportZoom)
      rasterScaleController?.setViewportZoom(viewportZoom)
    },
    setViewportInteractionActive: effectiveDprController.setViewportInteractionActive,
    dispose: () => {
      disposeTerminalLinks()
      cancelMouseServicePatch()
      disposeTerminalHitTargetCursorScope()
      disposeWebglCanvasTransformCleanupObserver()
      disposeTerminalPointerFocus()
      effectiveDprController.dispose()
      rasterScaleController?.dispose()
      renderer.dispose()
      diagnostics.dispose()
      disposeTerminalDisplayMeasurementHandle()
      disposeTerminalScreenObservation()
      disposeTerminalSelectionTestHandle()
      disposeTerminalFind()
      terminal.dispose()
    },
  }
}
