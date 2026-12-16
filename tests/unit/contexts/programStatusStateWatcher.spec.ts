import { describe, expect, it } from 'vitest'
import { ProgramStatusStateWatcher } from '../../../src/contexts/terminal/domain/programStatusStateWatcher'
import type { TerminalSessionState } from '../../../src/shared/contracts/dto'

const osc = (body: string) => `\u001b]7501;${body}\u0007`
const b64 = (value: string) => Buffer.from(value, 'utf8').toString('base64')

function createWatcher(app = 'antigravity') {
  const states: TerminalSessionState[] = []
  const watcher = new ProgramStatusStateWatcher({
    sessionId: 'session-1',
    app,
    onState: (sessionId, state) => {
      expect(sessionId).toBe('session-1')
      states.push(state)
    },
  })
  return { watcher, states }
}

describe('ProgramStatusStateWatcher', () => {
  it('maps the root record of its own program onto run states', () => {
    const { watcher, states } = createWatcher()
    watcher.start()
    watcher.noteOutput(`hello ${osc('state=working:app=antigravity')} world`)
    watcher.noteOutput(osc(`state=blocked:kind=auth:app=antigravity:msg=${b64('Sign in')}`))
    watcher.noteOutput(osc('state=working:app=antigravity'))
    watcher.noteOutput(osc('state=done:app=antigravity'))
    watcher.noteOutput(osc('state=error:app=antigravity'))
    watcher.noteOutput(osc('state=idle:app=antigravity'))

    expect(states).toEqual(['working', 'waiting', 'working', 'standby'])
  })

  it('ignores other programs, sub-records, clear and reports without an app', () => {
    const { watcher, states } = createWatcher()
    watcher.start()
    watcher.noteOutput(osc('state=working:app=other'))
    watcher.noteOutput(osc('state=working'))
    watcher.noteOutput(osc('state=working:app=antigravity:id=task/1'))
    watcher.noteOutput(osc('state=clear:app=antigravity'))

    expect(states).toEqual([])
  })

  it('reassembles a report split across output chunks', () => {
    const { watcher, states } = createWatcher()
    watcher.start()
    const report = osc('state=working:app=antigravity')
    for (const character of report) {
      watcher.noteOutput(character)
    }

    expect(states).toEqual(['working'])
  })

  it('observes nothing before start or after dispose', () => {
    const { watcher, states } = createWatcher()
    watcher.noteOutput(osc('state=working:app=antigravity'))
    watcher.start()
    watcher.dispose()
    watcher.noteOutput(osc('state=working:app=antigravity'))

    expect(states).toEqual([])
  })
})
