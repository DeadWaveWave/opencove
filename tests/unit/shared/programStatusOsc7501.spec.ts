// @vitest-environment node
import { describe, expect, it } from 'vitest'
import {
  PROGRAM_STATUS_MAX_SEQUENCE_BYTES,
  ProgramStatusScanner,
  parseProgramStatusReport,
} from '../../../src/shared/terminal/programStatusOsc7501'

const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64')
const osc = (body: string, terminator = '\u0007'): string => `\u001b]7501;${body}${terminator}`

describe('parseProgramStatusReport', () => {
  it('reads the report agy emits before sign-in', () => {
    expect(
      parseProgramStatusReport(
        `state=blocked:kind=auth:app=antigravity:msg=${b64('Sign in required')}`,
      ),
    ).toEqual({
      state: 'blocked',
      id: null,
      kind: 'auth',
      progress: null,
      app: 'antigravity',
      title: null,
      message: 'Sign in required',
    })
  })

  it('ignores feature queries, missing or unknown states', () => {
    expect(parseProgramStatusReport('?')).toBeNull()
    expect(parseProgramStatusReport('app=x')).toBeNull()
    expect(parseProgramStatusReport('state=failed')).toBeNull()
  })

  it('skips malformed pairs but applies the rest, last repeated key wins', () => {
    expect(
      parseProgramStatusReport('bogus:=x:Key=1:state=idle:state=working:progress=42'),
    ).toMatchObject({ state: 'working', progress: 42 })
  })

  it('keeps kind only for blocked and progress only for working or blocked', () => {
    expect(parseProgramStatusReport('state=done:kind=auth:progress=3')).toMatchObject({
      kind: null,
      progress: null,
    })
    expect(parseProgramStatusReport('state=working:progress=101')).toMatchObject({ progress: null })
    expect(parseProgramStatusReport('state=blocked:kind=other')).toMatchObject({ kind: null })
  })

  it('discards the whole report for a malformed id or unsafe text', () => {
    expect(parseProgramStatusReport('state=working:id=a//b')).toBeNull()
    expect(parseProgramStatusReport(`state=working:id=${'a/'.repeat(8)}a`)).toBeNull()
    expect(parseProgramStatusReport(`state=working:msg=${b64('line\nbreak')}`)).toBeNull()
    expect(parseProgramStatusReport(`state=working:title=${b64('\u0085next')}`)).toBeNull()
    expect(parseProgramStatusReport('state=working:msg=@@@')).toBeNull()
    expect(parseProgramStatusReport(`state=working:title=${b64('x'.repeat(193))}`)).toBeNull()
  })

  it('treats an out-of-set app as absent', () => {
    expect(parseProgramStatusReport(`state=idle:app=${'a'.repeat(33)}`)).toMatchObject({
      app: null,
    })
  })
})

describe('ProgramStatusScanner', () => {
  it('accepts both terminators and surrounding output', () => {
    const scanner = new ProgramStatusScanner()
    const reports = scanner.feed(
      `text${osc('state=working')}more${osc('state=idle', '\u001b\\')}tail`,
    )
    expect(reports.map(report => report.state)).toEqual(['working', 'idle'])
  })

  it('reassembles a report split at every byte', () => {
    const stream = `a\u001b[0m${osc(`state=blocked:kind=permission:msg=${b64('Run git push?')}`)}b`
    for (let split = 0; split <= stream.length; split += 1) {
      const scanner = new ProgramStatusScanner()
      const reports = [
        ...scanner.feed(stream.slice(0, split)),
        ...scanner.feed(stream.slice(split)),
      ]
      expect(reports).toHaveLength(1)
      expect(reports[0]).toMatchObject({
        state: 'blocked',
        kind: 'permission',
        message: 'Run git push?',
      })
    }
  })

  it('drops a sequence another escape interrupts and keeps scanning', () => {
    const scanner = new ProgramStatusScanner()
    expect(
      scanner.feed(`\u001b]7501;state=working\u001b[2J${osc('state=done')}`).map(r => r.state),
    ).toEqual(['done'])
  })

  it('discards an oversized sequence without buffering it unboundedly', () => {
    const scanner = new ProgramStatusScanner()
    const filler = 'x'.repeat(PROGRAM_STATUS_MAX_SEQUENCE_BYTES)
    expect(scanner.feed(`\u001b]7501;state=working:pad=${filler.slice(0, 2000)}`)).toEqual([])
    expect(scanner.feed(filler)).toEqual([])
    expect(scanner.feed(`\u0007${osc('state=idle')}`).map(r => r.state)).toEqual(['idle'])
  })

  it('ignores other OSC sequences', () => {
    const scanner = new ProgramStatusScanner()
    expect(scanner.feed('\u001b]2;title\u0007\u001b]9;4;3\u0007')).toEqual([])
  })
})
