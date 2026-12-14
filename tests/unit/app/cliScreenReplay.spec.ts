// @vitest-environment node
import { expect, it } from 'vitest'
import { replayOutput, replayScreen } from '../../../src/app/cli/core/screenReplay'
import { TerminalPresentationSession } from '../../../src/platform/terminal/presentation/TerminalPresentationSession'

const replay = (
  serializedScreen: string,
  cols = 40,
  rows = 6,
  bufferKind: 'normal' | 'alternate' = 'normal',
) => replayScreen({ serializedScreen, cols, rows, bufferKind })
it.each([
  [
    'forward spacing',
    'Claude\x1b[1CCode\x1b[2Casks\x1b[3Cfor\x1b[5Cpermission',
    ['Claude Code  asks   for     permission'],
  ],
  [
    'cursor-up overwrite',
    'first\r\nwrong\r\nthird\x1b[2A\rFIRST\x1b[1B\rRIGHT',
    ['FIRST', 'RIGHT', 'third'],
  ],
  ['CUP, home, back', '\x1b[3;5HDialog\x1b[HHeader\x1b[36D!', ['!eader', '', '    Dialog']],
  ['CJK and emoji cells', '你🙂\x1b[2CX\x1b[2;5H好\x1b[CZ', ['你🙂  X', '    好 Z']],
  [
    'OSC hyperlinks',
    '\x1b]8;;https://example.test\x1b\\link\x1b]8;;\x1b\\\x1b[Ctext',
    ['link text'],
  ],
  [
    'SGR and private modes',
    '\x1b[31mred\x1b[0m\x1b[?2004h\x1b[?1003h\x1b[?1004h\x1b[2Ctext',
    ['red  text'],
  ],
] as const)('renders %s golden', (_name, input, expected) => {
  const lines = replay(input)
  expect(lines).toEqual(expected)
  expect(lines).toMatchSnapshot()
})
it('implements CR, LF, BS, TAB and trims row padding', () => {
  expect(replay('ab\bX\tZ\r\nline\n!')).toEqual(['aX      Z', 'line', '    !'])
})
it('defaults and clamps all supported cursor movements', () => {
  expect(
    replay('\x1b[999B\x1b[999Cz\x1b[0A\x1b[0DX\x1b[FY\x1b[E\x1b[GQ\x1b[1d\x1b[;fH', 5, 4),
  ).toEqual(['H', 'Y', 'Q  X', '    z'])
})
it.each([
  ['K', 'abcdef\x1b[3G\x1b[K', ['ab']],
  ['1K', 'abcdef\x1b[3G\x1b[1K', ['   def']],
  ['2K', 'abcdef\x1b[2K', []],
  ['J', 'one\r\ntwo\r\nthree\x1b[2;2H\x1b[J', ['one', 't']],
  ['1J', 'one\r\ntwo\r\nthree\x1b[2;2H\x1b[1J', ['', '  o', 'three']],
  ['2J', 'one\r\ntwo\x1b[2J', []],
] as const)('implements erase %s', (_name, input, expected) =>
  expect(replay(input)).toEqual(expected),
)
it('clears both halves when overwriting or erasing a wide cell', () => {
  expect(replay('你好\x1b[2Gx')).toEqual([' x好'])
  expect(replay('你好\x1b[2G\x1b[K')).toEqual([])
})
it('keeps combining/emoji graphemes in one cell group and wraps at the right margin', () => {
  expect(replay('e\u0301👩🏽‍💻\x1b[C!')).toEqual(['é👩🏽‍💻 !'])
  expect(replay('123你Z', 4, 3)).toEqual(['123', '你Z'])
  expect(replay('1234X', 4, 3)).toEqual(['1234', 'X'])
})
const output = (
  serializedScreen: string,
  cols: number,
  rows: number,
  scrollback = 0,
  bufferKind: 'normal' | 'alternate' = 'normal',
) => replayOutput({ serializedScreen, cols, rows, bufferKind }, scrollback)

it('reads a line that wrapped at the right margin as the one line the program printed', () => {
  const printed = 'src/login.spec.ts:42 expected 200'
  expect(replay(`${printed}\r\nnext`, 10, 6)).toEqual([
    'src/login.',
    'spec.ts:42',
    ' expected',
    '200',
    'next',
  ])
  expect(output(`${printed}\r\nnext`, 10, 6)).toEqual({ lines: [printed, 'next'], rows: 5 })
  // A row that is exactly full and then ends is its own line.
  expect(output('1234567890\r\nnext', 10, 6).lines).toEqual(['1234567890', 'next'])
  // Wide characters that do not fit the last cell wrap whole.
  expect(output('123你好', 4, 3).lines).toEqual(['123你好'])
})

it('joins wrapped rows across the scrolled history and counts the rows they came from', () => {
  const lines = ['first line is long', 'second', 'third line is long too']
  expect(output(lines.join('\r\n'), 8, 2, 100)).toEqual({ lines, rows: 7 })
  // Without history only the visible rows remain: the tail of the last line.
  expect(output(lines.join('\r\n'), 8, 2)).toEqual({ lines: ['ne is long too'], rows: 2 })
})

it('starts a new line on a row that was erased, and keeps a drawn screen as rows', () => {
  expect(output('abcdefghij1234\x1b[2K\rnew', 10, 4).lines).toEqual(['abcdefghij', 'new'])
  expect(output('abcdefghij1234\x1b[H\x1b[Jnew', 10, 4).lines).toEqual(['new'])
  expect(output('\x1b[?1049habcdefghij1234', 10, 4, 0, 'alternate').lines).toEqual([
    'abcdefghij',
    '1234',
  ])
})

it('joins the wrapped lines of a real presentation-session serialization', async () => {
  const session = new TerminalPresentationSession({ sessionId: 'fixture', cols: 20, rows: 4 })
  try {
    const url = 'Dev server running at http://127.0.0.1:5173/'
    await session.applyOutput(1, `$ npm run dev\r\n${url}\r\n${'x'.repeat(45)}\r\nready\r\n$ `)
    const snapshot = await session.snapshot()
    expect(replayScreen(snapshot, 100)).toContain('Dev server running a')
    expect(replayOutput(snapshot, 100).lines).toEqual([
      '$ npm run dev',
      url,
      'x'.repeat(45),
      'ready',
      '$',
    ])
  } finally {
    session.dispose()
  }
})

it('scrolls LF at the bottom but cursor positioning never scrolls', () => {
  expect(replay('one\r\ntwo\r\nthree', 10, 2)).toEqual(['two', 'three'])
  expect(replay('a\x1b[999Bb', 10, 2)).toEqual(['a', ' b'])
})
it('selects the snapshot buffer without leaking normal content into alternate content', () => {
  const both = 'NORMAL\x1b[?1049h\x1b[HALT\x1b[2Cscreen\x1b[?2004h'
  expect(replay(both, 40, 6, 'alternate')).toEqual(['ALT  screen'])
  expect(replay(both)).toEqual(['NORMAL'])
  expect(replay('ALT ONLY', 40, 6, 'alternate')).toEqual(['ALT ONLY'])
})
it('ignores unsupported strings, charset escapes, CSI intermediates and truncated sequences', () => {
  expect(
    replay('a\x1b(0b\x1bPpayload\x1b\\c\x1b_ignored\x1b\\d\x1b[1 qE\x1b]unterminated'),
  ).toEqual(['abcdE'])
})
it.each(['normal', 'alternate'] as const)(
  'replays a real presentation-session serialization of %s content',
  async bufferKind => {
    const session = new TerminalPresentationSession({ sessionId: 'fixture', cols: 40, rows: 6 })
    try {
      await session.applyOutput(1, 'NORMAL HISTORY')
      const screen =
        '\x1b[H\x1b[2JClaude\x1b[CCode\x1b[2;3HPermission\x1b[3Cneeded\x1b[3;3H你\x1b[2Cready\x1b[?2004h'
      await session.applyOutput(2, (bufferKind === 'alternate' ? '\x1b[?1049h' : '') + screen)
      const snapshot = await session.snapshot()
      expect(snapshot.bufferKind).toBe(bufferKind)
      expect(replayScreen(snapshot)).toEqual([
        'Claude Code',
        '  Permission   needed',
        '  你  ready',
      ])
      expect({
        serializedScreen: snapshot.serializedScreen,
        lines: replayScreen(snapshot),
      }).toMatchSnapshot()
    } finally {
      session.dispose()
    }
  },
)

it('handles C1 CSI/OSC/ST and ignores their hidden payloads', () => {
  expect(replay('a\x9b2Cb\x9d8;;secret\x9clink\x9d8;;\x9c')).toEqual(['a  blink'])
})
it('honors an explicit normal buffer after alternate content and a switch back', () => {
  expect(replay('NORMAL\x1b[?1049hALT\x1b[?1049l\rHOME')).toEqual(['HOMEAL'])
})
it.each([
  [0, 24],
  [80, 0],
  [1.5, 10],
  [100000, 100000],
])('rejects invalid or unbounded geometry %s/%s', (cols, rows) => {
  expect(() => replay('x', cols, rows)).toThrow('Invalid terminal snapshot geometry')
})

it.each([
  ['abcdef\x1b[3G\x1b[X', ['ab def']],
  ['abcdef\x1b[3G\x1b[0X', ['ab def']],
  ['abcdef\x1b[3G\x1b[2X!', ['ab! ef']],
  ['abcdef\x1b[2G\x1b[999Xz', ['az']],
  ['你好\x1b[2G\x1b[X!', [' !好']],
  ['abcdef\x1b[X!', ['abcde!']],
  ['abc\x9b2G\x9bX!', ['a!c']],
] as const)('erases characters in place with ECH: %j', (serializedScreen, expected) => {
  expect(replay(serializedScreen, 6, 3)).toEqual(expected)
})

it('forgets a wide-character pad when the row is redrawn and then wraps at the margin', () => {
  // "日" did not fit after "abc": row 0 ended in padding. The progress line is then redrawn
  // over it (up, return, erase line) with text that wraps at the margin itself.
  const snapshot = {
    serializedScreen: 'abc日\x1b[1A\r\x1b[2Kwxyz12',
    cols: 4,
    rows: 3,
    bufferKind: 'normal' as const,
  }
  expect(replayOutput(snapshot).lines).toEqual(['wxyz12'])
  // Written over without an erase, the last cell is output again.
  expect(replayOutput({ ...snapshot, serializedScreen: 'abc日\x1b[1A\rwxyz12' }).lines).toEqual([
    'wxyz12',
  ])
})
