import { useCallback, useEffect, useRef } from 'react'
import type { Terminal } from '@xterm/xterm'
import type { MutableRefObject } from 'react'
import { resolveTerminalMinimumContrast, type TerminalThemeMode } from './theme'
import { runTerminalRenderMutationSafely } from './renderServiceSafety'
import { withTerminalBackgroundTransparency } from './terminalBackgroundTransparency'
import {
  createTerminalAppearanceRefreshCoordinator,
  getOrCreateTerminalAppearanceOwner,
  publishTerminalAppearanceSnapshot,
  resolveCurrentTerminalAppearanceValue,
  resolveDesiredTerminalAppearanceValue,
  type TerminalAppearanceRefreshCoordinator,
  type TerminalAppearanceTheme,
} from './terminalAppearance'

export function useTerminalThemeApplier({
  terminalRef,
  containerRef,
  terminalThemeMode = 'sync-with-ui',
  terminalLifecycleKey,
  presentedKind,
}: {
  terminalRef: MutableRefObject<Terminal | null>
  containerRef: MutableRefObject<HTMLDivElement | null>
  terminalThemeMode?: TerminalThemeMode
  terminalLifecycleKey?: string | number
  /** The kind the window presents as; its class picks the terminal colour (terminal-node.css). */
  presentedKind?: string
}): () => void {
  const coordinatorRef = useRef<{
    terminal: Terminal
    coordinator: TerminalAppearanceRefreshCoordinator
  } | null>(null)

  useEffect(() => {
    return () => {
      coordinatorRef.current?.coordinator.dispose()
      coordinatorRef.current = null
    }
  }, [terminalLifecycleKey])

  const applyTerminalTheme = useCallback(() => {
    const terminal = terminalRef.current
    if (!terminal) {
      return
    }

    const container = containerRef.current
    const terminalNode = container?.closest('.terminal-node') ?? null

    const currentTheme = (
      terminal.options as unknown as {
        theme?: Partial<TerminalAppearanceTheme>
      }
    ).theme
    const appearanceOwner = getOrCreateTerminalAppearanceOwner(
      terminal,
      resolveCurrentTerminalAppearanceValue({
        terminalThemeMode,
        scope: terminalNode,
        xtermTheme: currentTheme,
      }),
      { initiallyApplied: false },
    )
    const appliedAppearance = appearanceOwner.getAppliedSnapshot()
    if (appliedAppearance) {
      // A surviving Terminal may be attached to replacement DOM. Project only the currently
      // applied snapshot here; a pending desired revision remains invisible until its rAF commit.
      publishTerminalAppearanceSnapshot(container, appliedAppearance)
    }

    if (coordinatorRef.current?.terminal !== terminal) {
      coordinatorRef.current?.coordinator.dispose()
      coordinatorRef.current = {
        terminal,
        coordinator: createTerminalAppearanceRefreshCoordinator({
          owner: appearanceOwner,
          apply: snapshot => {
            terminal.options.theme = withTerminalBackgroundTransparency(
              { ...snapshot.xtermTheme },
              terminal.options.allowTransparency === true,
            )
            terminal.options.minimumContrastRatio = resolveTerminalMinimumContrast(
              snapshot.terminalScheme,
            )
          },
          refresh: snapshot => {
            const didRefresh = runTerminalRenderMutationSafely(() => {
              terminal.refresh(0, Math.max(0, terminal.rows - 1))
            })
            if (!didRefresh) {
              throw new Error('Terminal render surface is detached during theme refresh.')
            }
            publishTerminalAppearanceSnapshot(containerRef.current, snapshot)
          },
        }),
      }
    }

    const nextAppearance = resolveDesiredTerminalAppearanceValue({
      terminalThemeMode,
      sourceScope: terminalNode,
    })
    const coordinator = coordinatorRef.current.coordinator
    coordinator.request(appearanceOwner.update(nextAppearance))
    if (document.visibilityState === 'hidden') {
      coordinator.flushNow()
    }
  }, [containerRef, terminalRef, terminalThemeMode])

  useEffect(() => {
    // Kind colours pick the terminal's colour (terminal-node.css) without a theme change.
    if (typeof MutationObserver === 'undefined') {
      return undefined
    }
    const observer = new MutationObserver(applyTerminalTheme)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-cove-kind-colors'],
    })
    return () => observer.disconnect()
  }, [applyTerminalTheme])

  useEffect(() => {
    // A terminal that starts or stops running an Agent keeps its xterm while its window's kind
    // class changes in this commit, so resolve the colour again from the class the probe copies.
    applyTerminalTheme()
  }, [applyTerminalTheme, presentedKind])

  return applyTerminalTheme
}
