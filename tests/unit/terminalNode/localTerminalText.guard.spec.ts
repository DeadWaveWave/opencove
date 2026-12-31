import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  auditTerminalFiles,
  findTerminalWriteSites,
  importsXterm,
} from '../../support/terminalWriteScan'

const SRC = path.resolve(__dirname, '../../../src')
const FIX = 'write local text through `localTerminalText()` (CR+LF), see #765.'

// Every production file that writes into a terminal or imports an xterm module, with the audit's
// verdict. A terminal does not convert line feeds, so each writer must be audited: text from a PTY
// goes through unchanged, text OpenCove makes itself is built with `localTerminalText` /
// `formatProcessExitNotice`. The list may only shrink: a new file is added only after that audit, with
// its reason, and a file that stops writing or importing leaves the list.
const AUDITED_TERMINAL_FILES: Record<string, string> = {
  'app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync.ts':
    'SINK: exit notice for an inactive session, built by formatProcessExitNotice',
  'contexts/settings/presentation/renderer/terminalDisplayMeasurement.ts':
    'measures cell size with its own Terminal; writes no text',
  'contexts/workspace/presentation/renderer/components/TerminalNode.tsx':
    'mounts the terminal; writes nothing itself',
  'contexts/workspace/presentation/renderer/components/terminalNode/TerminalGeometryFeedback.tsx':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/applyPresentationSnapshot.ts':
    "SINK: write('') fence only, no text",
  'contexts/workspace/presentation/renderer/components/terminalNode/committedScreenState.ts':
    'SINK: persisted raw PTY data and serialize output, replayed unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/createRuntimeTerminalInputBridge.ts':
    'input path to the PTY; writes no terminal text',
  'contexts/workspace/presentation/renderer/components/terminalNode/diagnostics.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/effectiveDevicePixelRatio.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/hydrateFromSnapshot.ts':
    'SINK: epoch separators are CR+LF literals; screen text comes from serialize',
  'contexts/workspace/presentation/renderer/components/terminalNode/hydrationRouter.ts':
    'SINK: exit notice built by formatProcessExitNotice; PTY chunks unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/file-path-link-provider.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/hard-wrap-boundary.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/terminal-link-snapshot.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/url-link-provider.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/links/installTerminalLinks.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/links/terminalCwdObservation.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/openCodeThemeBridgeFactory.ts':
    'theme bridge; answers colour queries to the PTY, writes no terminal text',
  'contexts/workspace/presentation/renderer/components/terminalNode/opencodeOscColorQueryResponder.ts':
    'answers OSC colour queries to the PTY; writes no terminal text',
  'contexts/workspace/presentation/renderer/components/terminalNode/opencodeTuiThemeBridge.ts':
    'theme bridge; writes no terminal text',
  'contexts/workspace/presentation/renderer/components/terminalNode/outputScheduler.ts':
    'SINK: PTY chunks and local chunks (built by localTerminalText) written unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/patchXtermMouseService.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/preferredRenderer.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/registerDiagnostics.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/renderServiceSafety.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/replayBufferedHydrationOutput.ts':
    'SINK: exit notice built by formatProcessExitNotice; PTY chunks unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/restoredAgentVisibilityGate.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/runtimeHydrationStarter.ts':
    'starts hydration; writes through the router and scheduler',
  'contexts/workspace/presentation/renderer/components/terminalNode/runtimeRendererHealth.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/syncTerminalNodeSize.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalAppearance.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalFitProposal.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryCommitAck.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryCoordinator.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryDiagnostics.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryFit.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryLayout.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalGeometryStableMeasurement.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalHydrationLifecycle.ts':
    'hydration lifecycle; writes through the router and scheduler',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalRasterScaleController.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalRenderTestProbe.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate.ts':
    'SINK: persisted raw PTY replay, written unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalRuntimeDiagnostics.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalTitleObserver.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalViewportZoom.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalWindowsPtyReflow.ts':
    'resizes with the ConPTY reflow shim; writes no text',
  'contexts/workspace/presentation/renderer/components/terminalNode/testHarness.ts':
    "SINK: write('') fences for tests, no text",
  'contexts/workspace/presentation/renderer/components/terminalNode/useCommittedTerminalGeometry.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalAppearanceSync.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalFileDropPaste.ts':
    'pastes dropped paths as input to the PTY; writes no terminal text',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalFind.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalPlaceholderSession.ts':
    'SINK: placeholder replays persisted raw PTY data unchanged',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalRuntimeSession.events.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalRuntimeSession.initialGeometry.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalRuntimeSession.support.ts':
    'session wiring; writes through the router and scheduler',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalRuntimeSession.types.ts':
    'types of the session wiring',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalTestTranscriptMirror.ts':
    'diagnostics or test probe; reads terminal state, writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalThemeApplier.ts':
    'configures appearance, renderer, zoom or size; writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalViewportState.ts':
    'reads or observes the terminal (buffer, geometry, title, links); writes nothing',
  'contexts/workspace/presentation/renderer/components/terminalNode/xtermSession.ts':
    'builds the renderer terminal from the shared parser definition; writes nothing',
  'platform/terminal/presentation/TerminalPresentationSession.ts':
    'SINK: mirror of the PTY stream, applyOutput takes raw PTY data',
  'platform/terminal/presentation/serializeTerminalState.ts':
    'serializes a terminal; CR+LF and escape sequences only',
  'shared/runtime/terminalDisplayMeasurementRegistry.ts':
    'type of the measurement terminal; writes nothing',
  'shared/terminal/xtermParser.ts': 'the shared parser definition',
}

// A local helper that merely shares a sink's name; it logs a child process's output to a file.
const NOT_TERMINAL_WRITERS = new Set(['platform/process/ptyHost/processLogging.ts'])

function listSources(directory: string): string[] {
  return readdirSync(directory).flatMap(entry => {
    const full = path.join(directory, entry)
    return statSync(full).isDirectory() ? listSources(full) : /\.tsx?$/.test(entry) ? [full] : []
  })
}

function bareLineFeedIn(source: string): boolean | null {
  const sites = findTerminalWriteSites(source)
  return sites.length === 0 ? null : sites.some(site => site.bareLineFeed)
}

describe('scanner for terminal writes', () => {
  it.each([
    ['a string literal', "terminal.write('a\\nb')", true],
    ['a template literal', 'outputScheduler.handleChunk(`x\\n${code}`)', true],
    ['a concatenation', "terminal.write('x' + '\\ny')", true],
    ['writeln', "terminal.writeln('a\\nb')", true],
    ['writeChunk', "writeChunk('a\\nb')", true],
    ['a raw line break in a template literal', 'terminal.write(`a\nb`)', true],
    ['a raw line break in a template tail', 'terminal.write(`a${x}b\nc`)', true],
    ['term.write', "term.write('a\\nb')", true],
    ['an optional terminal?.write', "terminal?.write('a\\nb')", true],
    ['session.terminal.write', "session.terminal.write('a\\nb')", true],
    ['props.terminal.write', "props.terminal.write('a\\nb')", true],
    ['terminalRef.current.write', "terminalRef.current.write('a\\nb')", true],
    ['this.terminal.write', "this.terminal.write('a\\nb')", true],
    ['XTerm.write (any case)', "XTerm.write('a\\nb')", true],
    ['a const argument', "const msg = '\\n[x]\\n'\nterminal.write(msg)", true],
    ['a const built with + nl +', "const nl = '\\n'\nterminal.write('a' + nl + 'b')", true],
    ['a bare LF after a CR+LF', "terminal.write('a\\r\\nb\\nc')", true],
    ['CR+LF', "terminal.write('a\\r\\nb')", false],
    ['a const with CR+LF', "const msg = 'a\\r\\nb'\nterminal.write(msg)", false],
    ['an escaped backslash', "terminal.write('a\\\\nb')", false],
    ['a local text builder', "terminal.write(localTerminalText('a\\nb'))", false],
    [
      'a const from a local text builder',
      "const msg = localTerminalText('a\\nb')\nterminal.write(msg)",
      false,
    ],
    ['the exit notice builder', 'handleChunk(formatProcessExitNotice(code))', false],
    ['PTY data', 'terminal.write(data)', false],
    ['an unrelated stream', "process.stdout.write('a\\n')", null],
    ['a receiver that is not a terminal', "socket.write('a\\n')", null],
  ])('flags %s', (_name, source, bare) => {
    expect(bareLineFeedIn(source)).toBe(bare)
  })

  it.each([
    ['a value import', "import { Terminal } from '@xterm/xterm'", true],
    ['a type import', "import type { Terminal } from '@xterm/xterm'", true],
    ['the headless build', "import { Terminal } from '@xterm/headless'", true],
    ['a subpath', "import '@xterm/xterm/css/xterm.css'", true],
    ['the shared parser', "import { x } from '../../shared/terminal/xtermParser'", true],
    ['a require call', "const { Terminal } = require('@xterm/xterm')", true],
    ['an addon', "import { FitAddon } from '@xterm/addon-fit'", false],
    ['an unrelated module', "import { a } from './a'", false],
  ])('recognises the import of %s', (_name, source, imports) => {
    expect(importsXterm(source)).toBe(imports)
  })

  it('names a new file that imports an xterm module and is not on the list', () => {
    const files = new Map([
      ['audited.ts', "import type { Terminal } from '@xterm/xterm'"],
      ['banner.ts', "import { Terminal } from '@xterm/xterm'\nexport const t = new Terminal()"],
      ['plain.ts', 'export const a = 1'],
    ])

    expect(auditTerminalFiles(files, new Set(['audited.ts'])).unaudited).toEqual(['banner.ts'])
  })

  it('names a new file with a write sink that is not on the list', () => {
    const files = new Map([['writer.ts', 'session.terminal.write(data)']])

    expect(auditTerminalFiles(files, new Set()).unaudited).toEqual(['writer.ts'])
  })

  it('names an audited file that no longer writes or imports', () => {
    const files = new Map([['gone.ts', 'export const a = 1']])

    expect(auditTerminalFiles(files, new Set(['gone.ts'])).stale).toEqual(['gone.ts'])
  })
})

describe('text written into a terminal', () => {
  const files = new Map(
    listSources(SRC).map(file => [
      path.relative(SRC, file).split(path.sep).join('/'),
      readFileSync(file, 'utf8'),
    ]),
  )
  const audit = auditTerminalFiles(
    files,
    new Set(Object.keys(AUDITED_TERMINAL_FILES)),
    NOT_TERMINAL_WRITERS,
  )

  it('never contains a bare line feed written by OpenCove', () => {
    expect(audit.bareLineFeeds, FIX).toEqual([])
  })

  it('is written only by audited files', () => {
    expect(
      audit.unaudited,
      'these files write into a terminal or import an xterm module: audit them, then list them with a reason in AUDITED_TERMINAL_FILES',
    ).toEqual([])
  })

  it('lists no file that no longer writes or imports', () => {
    expect(audit.stale, 'remove these from AUDITED_TERMINAL_FILES').toEqual([])
  })
}, 30_000)
