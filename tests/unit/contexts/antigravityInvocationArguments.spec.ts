import { describe, expect, it } from 'vitest'
import { resolveAntigravityInvocationArguments } from '../../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityInvocationArguments'
import { resolveTerminalAgentInvocationArguments } from '../../../src/contexts/agent/infrastructure/terminal-activity/TerminalAgentInvocationArguments'
import { ANTIGRAVITY_HELP_FLAGS, parseGoFlags } from '../../fixtures/provider-argv/goFlag.mjs'

const ID = '0f6a2b9e-3c4d-4e5f-8a7b-1c2d3e4f5a6b'

// What Go's flag package and agy make of a command line, read through the fixture port.
function expectedFromGo(args: readonly string[]): unknown {
  let parsed: ReturnType<typeof parseGoFlags>
  try {
    parsed = parseGoFlags(args, ANTIGRAVITY_HELP_FLAGS)
  } catch {
    return { kind: 'passthrough' }
  }
  const { values, positionals } = parsed
  if (positionals.length > 0 || values['--hub'] === 'true') {
    return { kind: 'passthrough' }
  }
  const resumeValue = ['--conversation', '--r', '--resume']
    .map(name => values[name])
    .filter((value): value is string => value !== undefined)
    .at(-1)
  const continued = values['--continue'] === 'true' || values['--c'] === 'true'
  return {
    kind: 'interactive',
    launchMode: resumeValue !== undefined || continued ? 'resume' : 'new',
    expectedResumeSessionId: resumeValue?.trim().toLowerCase() || null,
    userSettings: values['--settings'] !== undefined,
  }
}

describe('user-typed agy command lines', () => {
  it.each([
    [[]],
    [['--model', 'gemini-3-pro']],
    [['--model=gemini-3-pro', '--dangerously-skip-permissions']],
    [['-i', 'fix the build']],
    [['--prompt-interactive', '--help']],
    [['--prompt-interactive=update']],
    [['--conversation', ID]],
    [['-r', ID.toUpperCase()]],
    [['--resume=' + ID, '--model', 'm']],
    [['-c']],
    [['--continue', '--sandbox']],
    [['-conversation', ID]],
    [['--settings', '{"theme":"dark"}']],
    [['--settings=./mine.json', '-c']],
    [['--add-dir', 'update']],
    [['--mode', 'plan', '--effort', 'high']],
    [['--']],
    [['update']],
    [['login']],
    [['--model', 'm', 'conversations', 'list']],
    [['--', 'update']],
    [['--hub']],
    [['--bogus']],
    [['--model']],
    [['---model=m']],
    [['-=x']],
    [['--continue=false']],
  ])('reads %j the way agy does', args => {
    expect(resolveAntigravityInvocationArguments(args)).toEqual(expectedFromGo(args))
  })

  it.each([
    [['-p', 'hi']],
    [['--print', 'hi']],
    [['--prompt=hi']],
    [['-h']],
    [['--help']],
    [['--version']],
    [['--continue=maybe']],
  ])('runs %j as typed', args => {
    expect(resolveAntigravityInvocationArguments(args)).toEqual({ kind: 'passthrough' })
  })

  it('reads a disabled continue switch as a new conversation', () => {
    expect(resolveAntigravityInvocationArguments(['--continue=false'])).toMatchObject({
      kind: 'interactive',
      launchMode: 'new',
    })
  })

  it('gives the terminal registry the resume intent of an interactive line only', () => {
    expect(resolveTerminalAgentInvocationArguments('antigravity', ['-r', ID])).toEqual({
      launchMode: 'resume',
      expectedResumeSessionId: ID,
    })
    expect(resolveTerminalAgentInvocationArguments('antigravity', ['-c'])).toEqual({
      launchMode: 'resume',
      expectedResumeSessionId: null,
    })
    expect(resolveTerminalAgentInvocationArguments('antigravity', ['login'])).toEqual({
      launchMode: 'new',
      expectedResumeSessionId: null,
    })
  })
})
