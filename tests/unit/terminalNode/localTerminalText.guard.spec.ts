import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { findTerminalWriteSites } from '../../support/terminalWriteScan'

const SRC = path.resolve(__dirname, '../../../src')

// Every production file that writes into a terminal. A terminal does not convert line feeds, so each
// writer must be audited: text from a PTY goes through unchanged, text OpenCove makes itself is built
// with `localTerminalText` / `formatProcessExitNotice`. Add a file here only after that audit.
const AUDITED_WRITERS = [
  'app/renderer/shell/hooks/usePtyWorkspaceRuntimeSync.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/applyPresentationSnapshot.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/committedScreenState.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/hydrationRouter.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/hydrateFromSnapshot.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/outputScheduler.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/replayBufferedHydrationOutput.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/testHarness.ts',
  'contexts/workspace/presentation/renderer/components/terminalNode/useTerminalPlaceholderSession.ts',
  'platform/terminal/presentation/TerminalPresentationSession.ts',
]

// A local helper that merely shares a sink's name; it logs a child process's output to a file.
const NOT_TERMINAL_WRITERS = new Set(['platform/process/ptyHost/processLogging.ts'])

function listSources(directory: string): string[] {
  return readdirSync(directory).flatMap(entry => {
    const full = path.join(directory, entry)
    return statSync(full).isDirectory() ? listSources(full) : /\.tsx?$/.test(entry) ? [full] : []
  })
}

describe('scanner for terminal writes', () => {
  it.each([
    ['a string literal', "terminal.write('a\\nb')", true],
    ['a template literal', 'outputScheduler.handleChunk(`x\\n${code}`)', true],
    ['a concatenation', "terminal.write('x' + '\\ny')", true],
    ['CR+LF', "terminal.write('a\\r\\nb')", false],
    ['a local text builder', "terminal.write(localTerminalText('a\\nb'))", false],
    ['PTY data', 'terminal.write(data)', false],
    ['an unrelated stream', "process.stdout.write('a\\n')", null],
  ])('flags %s', (_name, source, bare) => {
    const sites = findTerminalWriteSites(source)
    expect(sites.length === 0 ? null : sites.some(site => site.bareLineFeed)).toBe(bare)
  })
})

describe('text written into a terminal', () => {
  const found = listSources(SRC).flatMap(file => {
    const sites = findTerminalWriteSites(readFileSync(file, 'utf8'))
    const relative = path.relative(SRC, file).split(path.sep).join('/')
    return sites.length > 0 && !NOT_TERMINAL_WRITERS.has(relative)
      ? [{ file: relative, sites }]
      : []
  })

  it('never contains a bare line feed written by OpenCove', () => {
    const offenders = found.flatMap(({ file, sites }) =>
      sites.filter(site => site.bareLineFeed).map(site => `${file}:${site.line} ${site.sink}`),
    )

    expect(offenders).toEqual([])
  })

  it('is written only by audited files', () => {
    expect(found.map(entry => entry.file).sort()).toEqual([...AUDITED_WRITERS].sort())
  })
})
