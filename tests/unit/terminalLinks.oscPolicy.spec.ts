// @vitest-environment happy-dom
import { Terminal, type ILink, type ILinkProvider } from '@xterm/xterm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CJK_LINK_BOUNDARY_PUNCTUATION,
  shouldRejectTerminalOscLink,
} from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/linkProviders/link-boundaries'
import { installTerminalLinks } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/links/installTerminalLinks'
import {
  TERMINAL_LINK_EVENT,
  type TerminalLinkIntent,
} from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/links/linkHostEvent'
import { writeTerminalReplayAsync } from '../../src/contexts/workspace/presentation/renderer/components/terminalNode/terminalReplayGate'

const uri = 'http://www.example.com/docs/page.html'
const rejected = `${uri}，后面是中文说明：`
const claudeBytes = new TextEncoder().encode(
  `请参考 \x1b]8;;${rejected}\x07${rejected}\x1b]8;;\x07`,
)
const cleanup: (() => void)[] = []
const write = (terminal: Terminal, data: string | Uint8Array) =>
  new Promise<void>(resolve => terminal.write(data, resolve))

afterEach(() => {
  cleanup
    .splice(0)
    .reverse()
    .forEach(dispose => dispose())
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setup() {
  const terminal = new Terminal({ allowProposedApi: true, cols: 120, rows: 4 })
  cleanup.push(() => terminal.dispose())
  const element = document.createElement('div')
  const screen = element.appendChild(document.createElement('div'))
  screen.className = 'xterm-screen'
  document.body.appendChild(element)
  cleanup.push(() => element.remove())
  vi.spyOn(terminal, 'element', 'get').mockReturnValue(element)
  vi.spyOn(screen, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 1200, 80))
  vi.spyOn(terminal, 'refresh').mockImplementation(() => undefined)
  vi.spyOn(terminal, 'hasSelection').mockReturnValue(false)
  const intents: TerminalLinkIntent[] = []
  element.addEventListener(TERMINAL_LINK_EVENT, event => {
    intents.push((event as CustomEvent<TerminalLinkIntent>).detail)
  })
  const dispose = installTerminalLinks(terminal)
  cleanup.push(dispose)
  // Read the real native provider: the public buffer API does not expose OSC attributes.
  // Production uses only public APIs; this probe verifies precedence without mocking xterm.
  const providers = (
    terminal as unknown as {
      _core: { _linkProviderService: { linkProviders: ILinkProvider[] } }
    }
  )._core._linkProviderService.linkProviders
  const links = (provider: ILinkProvider, row = 1) => {
    let result: ILink[] = []
    provider.provideLinks(row, value => {
      result = value ?? []
    })
    return result
  }
  const nativeLinks = (row = 1) => links(providers[0], row)
  const linkAt = (column: number, row = 1) =>
    providers
      .flatMap(provider => links(provider, row))
      .find(link => link.range.start.x <= column && link.range.end.x >= column)
  const mouse = (type: string, column: number, direct = false) =>
    new MouseEvent(type, {
      bubbles: true,
      clientX: (column - 0.5) * 10,
      clientY: 10,
      button: 0,
      detail: 1,
      ctrlKey: direct && !/mac/i.test(navigator.platform),
      metaKey: direct && /mac/i.test(navigator.platform),
    })
  const hover = (link: ILink, column: number) => link.hover?.(mouse('mousemove', column), link.text)
  const click = (column: number, direct = false) => {
    screen.dispatchEvent(mouse('mousedown', column, direct))
    screen.dispatchEvent(mouse('mouseup', column, direct))
  }
  return { terminal, intents, nativeLinks, linkAt, hover, click, mouse, dispose }
}

describe('OSC 8 prose boundary policy', () => {
  it.each([
    ['', false],
    ['https://example.com/ascii?q=a(b)&x=1;2', false],
    ['https://example.com/a%EF%BC%8C%E7%83%AD%E5%8A%9B', false],
    ['https://zh.wikipedia.org/wiki/中文', false],
    ['https://example.com/a?q=中文', false],
    ['https://example.com/a.html，中文', true],
    ['HTTP://example.com/a（副本）', true],
    ['https://example.com/a\u3000b', false],
    ['file:///x/副本（1）.md', false],
    ['ftp://example.com/副本（1）.md', false],
    ['mailto:中文，说明@example.com', false],
  ])('rejects %s only when it is a web URI with boundary punctuation', (value, expected) => {
    expect(shouldRejectTerminalOscLink(value)).toBe(expected)
  })

  it('uses every shared CJK boundary, including punctuation inside the URI', () => {
    for (const punctuation of CJK_LINK_BOUNDARY_PUNCTUATION) {
      expect(shouldRejectTerminalOscLink(`https://example.com/a${punctuation}b`)).toBe(true)
    }
  })
})

it.each(['live UTF-8 bytes', 'replayed output'])(
  'leaves Claude prose to text detection for %s',
  async mode => {
    const { terminal, nativeLinks, linkAt, hover, intents } = setup()
    const nativeHover = vi.spyOn(terminal.options.linkHandler!, 'hover')
    if (mode === 'live UTF-8 bytes') {
      await write(terminal, claudeBytes)
    } else {
      await writeTerminalReplayAsync(terminal, new TextDecoder().decode(claudeBytes))
    }
    expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe(`请参考 ${rejected}`)
    expect(nativeLinks()).toEqual([])
    const link = linkAt(8)!
    expect({ text: link.text, range: link.range }).toEqual({
      text: uri,
      range: { start: { x: 8, y: 1 }, end: { x: 7 + uri.length, y: 1 } },
    })
    expect(linkAt(8 + uri.length)).toBeUndefined()
    expect(linkAt(10 + uri.length)).toBeUndefined()
    hover(link, 8)
    expect(intents.map(intent => [intent.action, intent.text])).toEqual([['hover', uri]])
    expect(nativeHover).not.toHaveBeenCalled()
  },
)

it('ends the previous destination on an unclosed switch and makes rejected native links inert', async () => {
  const { terminal, nativeLinks, hover, click, mouse, intents, linkAt } = setup()
  const accepted = 'https://example.com/explicit'
  await write(
    terminal,
    `\x1b]8;;${accepted}\x07First \x1b]8;;${rejected}\x07中文说明\x1b]8;;${rejected}\x07后文\x1b]8;;\x07`,
  )
  const native = nativeLinks()
  expect(native.map(link => link.text)).toEqual([accepted, rejected, rejected])
  expect(native[0].range.end.x).toBe(6)
  hover(native[1], 7)
  vi.useFakeTimers()
  click(7)
  native[1].activate(mouse('mouseup', 7), rejected)
  await vi.advanceTimersByTimeAsync(300)
  click(7, true)
  native[1].activate(mouse('mouseup', 7, true), rejected)
  expect(intents).toEqual([])
  vi.useRealTimers()
  await write(terminal, `\r\n\x1b]8;;${rejected}\x07${rejected}\x1b]8;;\x07`)
  // A proper close returns the next rejected open to the normal text-detection path.
  expect(nativeLinks(2)).toEqual([])
  expect(linkAt(1, 2)?.text).toBe(uri)
})

it('preserves an explicit destination with params, URI semicolons and a different label', async () => {
  const { terminal, nativeLinks, hover, click, intents } = setup()
  const explicit = 'https://example.com/a;b?q=中文'
  await write(terminal, `\x1b]8;id=report:foo=bar;${explicit}\x1b\\Open report\x1b]8;;\x1b\\`)
  const link = nativeLinks()[0]
  expect(link.text).toBe(explicit)
  expect(link.range).toEqual({ start: { x: 1, y: 1 }, end: { x: 11, y: 1 } })
  hover(link, 2)
  click(2, true)
  expect(intents.map(intent => [intent.action, intent.text])).toEqual([
    ['hover', explicit],
    ['open', explicit],
  ])
})

it('removes the OSC gate with the link installation', async () => {
  const { terminal, dispose, nativeLinks } = setup()
  dispose()
  cleanup.pop()
  await write(terminal, claudeBytes)
  expect(nativeLinks().map(link => link.text)).toEqual([rejected])
})
