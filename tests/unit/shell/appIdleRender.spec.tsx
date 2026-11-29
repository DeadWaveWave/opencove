import React, { Profiler } from 'react'
import { act, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AppHeader } from '../../../src/app/renderer/shell/components/AppHeader'
import { useRendererDiagnosticsEngine } from '../../../src/app/renderer/shell/hooks/useRendererDiagnosticsEngine'
import { rendererDiagnosticsStore } from '../../../src/app/renderer/performanceDiagnostics/rendererDiagnosticsEngine'
import {
  installDiagnosticsEnvironment,
  processSnapshotFixture,
} from '../diagnostics/rendererDiagnosticsEngine.harness'

/**
 * `App` calls `useRendererDiagnosticsEngine()` and renders `AppHeader`; this harness is that pair.
 * `appRenders` counts the harness body (the stand-in for `App`), `commits` counts every commit in
 * the tree, so a leaf-only commit shows in `commits` and not in `appRenders`.
 */
let appRenders = 0
let commits = 0

function AppUnderTest({
  monitorEnabled,
  monitorOpen,
}: {
  monitorEnabled: boolean
  monitorOpen: boolean
}): React.JSX.Element {
  appRenders += 1
  useRendererDiagnosticsEngine()
  return (
    <AppHeader
      activeWorkspaceName="Workspace"
      activeWorkspacePath="/tmp/workspace"
      isControlCenterOpen={false}
      isCommandCenterOpen={false}
      isPerformanceMonitorEnabled={monitorEnabled}
      isPerformanceMonitorOpen={monitorOpen}
      isIssueReportOpen={false}
      commandCenterShortcutHint="—"
      updateState={null}
      onToggleControlCenter={noop}
      onToggleCommandCenter={noop}
      onTogglePerformanceMonitor={noop}
      onClosePerformanceMonitor={noop}
      onToggleIssueReport={noop}
      onCloseIssueReport={noop}
      onOpenSettings={noop}
      onCheckForUpdates={noop}
      onDownloadUpdate={noop}
      onInstallUpdate={noop}
    />
  )
}

function noop(): void {
  return undefined
}

let environment: ReturnType<typeof installDiagnosticsEnvironment> | null = null

function mountIdleApp(props: { monitorEnabled: boolean; monitorOpen: boolean }) {
  environment = installDiagnosticsEnvironment()
  ;(window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi = {
    performanceDiagnostics: { getSnapshot: vi.fn(async () => processSnapshotFixture) },
    debug: { logTerminalDiagnostics: vi.fn(), logRuntimeDiagnostics: vi.fn() },
    clipboard: { readText: vi.fn(async () => ''), writeText: vi.fn(async () => undefined) },
  } as unknown as Window['opencoveApi']
  const view = render(
    <Profiler
      id="shell"
      onRender={() => {
        commits += 1
      }}
    >
      <AppUnderTest {...props} />
    </Profiler>,
  )
  // One `act` per step: a batch around the whole loop would merge the ticks into one commit.
  const advance = (ms: number, frameMs?: number) => environment!.advance(ms, frameMs, act)
  // Let the first publishes land: 30 calm frames take the status from sampling to normal.
  advance(3_000)
  const ticks = { dom: 0 }
  const unsubscribe = rendererDiagnosticsStore.subscribe((state, previous) => {
    if (state.dom !== previous.dom) {
      ticks.dom += 1
    }
  })
  appRenders = 0
  commits = 0
  return { view, advance, ticks, unsubscribe }
}

afterEach(() => {
  environment?.dispose()
  environment = null
  delete (window as typeof window & { opencoveApi?: Window['opencoveApi'] }).opencoveApi
})

describe('shell render count at idle', () => {
  it('commits nothing in the shell while the samplers run and the monitor is off', () => {
    const { view, advance, ticks, unsubscribe } = mountIdleApp({
      monitorEnabled: false,
      monitorOpen: false,
    })

    advance(10_000)

    expect(ticks.dom).toBeGreaterThanOrEqual(9)
    expect(appRenders).toBe(0)
    expect(commits).toBe(0)
    unsubscribe()
    view.unmount()
  })

  it('re-renders the status button only when the status changes, never the shell', () => {
    const { view, advance, ticks, unsubscribe } = mountIdleApp({
      monitorEnabled: true,
      monitorOpen: false,
    })

    advance(10_000)
    expect(ticks.dom).toBeGreaterThanOrEqual(9)
    expect(appRenders).toBe(0)
    expect(commits).toBe(0)

    // One slow frame turns the status to janky. The leaves that select it render (the button and
    // the closed panel); the shell does not. One to two commits: the closed panel's mount effect
    // calls `setCopyStatus(null)`, and its first re-render lands as a second, scheduler-lane
    // commit when the file ran an earlier test.
    advance(140, 140)
    advance(1_100)
    expect(rendererDiagnosticsStore.getState().status).toBe('janky')
    expect(appRenders).toBe(0)
    expect(commits).toBeGreaterThanOrEqual(1)
    expect(commits).toBeLessThanOrEqual(2)
    unsubscribe()
    view.unmount()
  })

  it('updates the open panel about once a second without rendering the shell', () => {
    const { view, advance, unsubscribe } = mountIdleApp({
      monitorEnabled: true,
      monitorOpen: true,
    })

    advance(10_000)

    expect(appRenders).toBe(0)
    expect(commits).toBeGreaterThanOrEqual(10)
    unsubscribe()
    view.unmount()
  })
})
