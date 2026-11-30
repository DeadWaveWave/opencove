import { Terminal } from '@xterm/xterm'
import { afterEach, describe, expect, it } from 'vitest'
import { observeTerminalTitle } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalTitleObserver'
import { writeTerminalReplayAsync } from '../../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate'
import { onTerminalTitleChanged } from '../../../src/contexts/workspace/presentation/renderer/utils/terminalTitleSignal'

const terminals: Terminal[] = []
const unsubscribes: Array<() => void> = []

function observe(): { terminal: Terminal; signals: string[] } {
  const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: 8 })
  terminals.push(terminal)
  observeTerminalTitle(terminal, 'runtime-1')
  const signals: string[] = []
  unsubscribes.push(onTerminalTitleChanged(sessionId => signals.push(sessionId)))
  return { terminal, signals }
}

const writeLive = (terminal: Terminal, data: string) =>
  new Promise<void>(resolve => terminal.write(data, resolve))
// What Claude Code prints: OSC 0 with a status glyph before the session name.
const retitle = (title: string) => `\u001b]0;${title}\u0007`

describe('observeTerminalTitle', () => {
  afterEach(() => {
    unsubscribes.splice(0).forEach(unsubscribe => unsubscribe())
    terminals.splice(0).forEach(terminal => terminal.dispose())
  })

  it('signals when the agent renames its terminal, e.g. after /rename', async () => {
    const { terminal, signals } = observe()
    await writeLive(terminal, retitle('✳ Claude Code'))
    await writeLive(terminal, retitle('✳ Terminal replay gate'))
    await writeLive(terminal, `\u001b]2;✳ Renamed again\u0007`)
    expect(signals).toEqual(['runtime-1', 'runtime-1', 'runtime-1'])
  })

  it('ignores status glyph changes that keep the same name', async () => {
    const { terminal, signals } = observe()
    await writeLive(terminal, retitle('✳ Terminal replay gate'))
    await writeLive(terminal, retitle('⠋ Terminal replay gate'))
    await writeLive(terminal, retitle('✶ Terminal replay gate'))
    await writeLive(terminal, retitle('✳'))
    expect(signals).toEqual(['runtime-1'])
  })

  it('ignores titles in replayed history', async () => {
    const { terminal, signals } = observe()
    await writeTerminalReplayAsync(terminal, `${retitle('✳ Old name')}restored screen\r\n`)
    expect(signals).toEqual([])
  })
})
