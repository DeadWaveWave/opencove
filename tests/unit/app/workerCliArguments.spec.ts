import {
  readRepeatedWorkerFlagValues,
  readWorkerFlagValue,
  resolveStartedBy,
  selectWorkerComposition,
} from '../../../src/app/worker/workerCliArguments'

describe('Worker CLI arguments', () => {
  it('reads an opaque token that starts with option characters from inline syntax', () => {
    expect(readWorkerFlagValue(['--token=--opaque-token'], '--token')).toBe('--opaque-token')
  })

  it('does not consume the next flag when a separate value is missing', () => {
    expect(readWorkerFlagValue(['--token', '--port', '4317'], '--token')).toBeNull()
  })

  it('supports repeated inline approved roots', () => {
    expect(
      readRepeatedWorkerFlagValues(
        ['--approve-root=/repo/one', '--approve-root', '/repo/two'],
        '--approve-root',
      ),
    ).toEqual(['/repo/one', '/repo/two'])
  })

  it('accepts managed as a started-by label, inline or separate', () => {
    expect(resolveStartedBy(['--started-by=managed'])).toBe('managed')
    expect(resolveStartedBy(['--started-by', 'managed'])).toBe('managed')
    expect(resolveStartedBy(['--started-by=desktop'])).toBe('desktop')
    expect(resolveStartedBy([])).toBe('cli')
  })

  it('rejects an unknown started-by label', () => {
    expect(() => resolveStartedBy(['--started-by=other'])).toThrow(
      '[worker] invalid --started-by: other',
    )
  })

  it('selects the Desktop-managed composition only for desktop launches', () => {
    expect(selectWorkerComposition('desktop')).toBe('desktop-managed')
    expect(selectWorkerComposition('managed')).toBe('control-surface')
    expect(selectWorkerComposition('cli')).toBe('control-surface')
  })
})
