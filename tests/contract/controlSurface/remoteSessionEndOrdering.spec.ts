// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createRemoteSessionWorld,
  interleavings,
  REPLAY_WINDOW_MAX_BYTES,
  type RemoteSessionWorld,
} from './remoteSessionEnd.testUtils'

vi.mock('ws', async importOriginal => ({
  ...(await importOriginal<object>()),
  default: (await import('../../support/inMemoryWebSocket')).InMemoryWebSocket,
}))

type Step = readonly [name: string, run: () => void | Promise<void>]
type Scenario = (world: RemoteSessionWorld) => Promise<{
  /** Steps of one sequence keep their order; the sequences are merged in every possible way. */
  sequences: ReadonlyArray<readonly Step[]>
  /** What is wrong once everything that was still under way has arrived; null when nothing is. */
  problem: () => string | null | Promise<string | null>
}>

const CONCURRENT_SESSION = 'concurrent'

/**
 * Plays a scenario once for every order of its steps, each in a fresh pair of Workers, and
 * counts the orders that went wrong. A second session shares the connection throughout and must
 * neither end nor lose output.
 */
async function playEveryOrder(
  scenario: Scenario,
): Promise<{ played: number; wrong: number; examples: string[] }> {
  const wrong: string[] = []
  let orders: number[][] | null = null
  let played = 0
  for (; orders === null || played < orders.length; played += 1) {
    /* eslint-disable no-await-in-loop -- the order of the steps is the subject */
    const world = await createRemoteSessionWorld()
    try {
      world.start(CONCURRENT_SESSION)
      const concurrent = world.spawnAnswered(CONCURRENT_SESSION)
      await world.settlePromises()
      world.requestsArrive()
      world.print(CONCURRENT_SESSION, 'before ')

      const { sequences, problem } = await scenario(world)
      orders ??= interleavings(sequences.map(sequence => sequence.length))
      const next = sequences.map(sequence => sequence.values())
      const order = orders[played]!.map(sequence => next[sequence]!.next().value!)
      for (const [, step] of order) {
        await step()
        await world.settlePromises()
      }
      world.print(CONCURRENT_SESSION, 'after')
      await world.settle()

      const problems = [
        await problem(),
        (await world.reconnectAttachesEndedSession())
          ? 'a session that has ended is attached again'
          : null,
        world.ended.some(({ homeSessionId }) => homeSessionId === concurrent)
          ? 'the concurrent session ended'
          : null,
        world.homeHub.snapshotSession(concurrent).scrollback === 'before after'
          ? null
          : 'the concurrent session lost output',
      ].filter(entry => entry !== null)
      if (problems.length > 0) {
        wrong.push(`${order.map(([name]) => name).join(' > ')}: ${problems.join('; ')}`)
      }
    } finally {
      world.dispose()
    }
    /* eslint-enable no-await-in-loop */
  }
  return { played, wrong: wrong.length, examples: wrong.slice(0, 20) }
}

const EXIT_CODE = 7
/**
 * An escape sequence that draws nothing, of more than half the replay window: the remote Worker can
 * replay only the last such chunk.
 */
const LARGE = `\u001b]9999;${'x'.repeat(REPLAY_WINDOW_MAX_BYTES / 2)}\u0007`

/** A session on the remote Worker that prints two chunks and ends. */
function shortSession(world: RemoteSessionWorld, name = 'short') {
  world.start(name)
  let homeSessionId = ''
  const program: Step[] = [
    [`${name} prints one`, () => world.print(name, 'one ')],
    [`${name} prints two`, () => world.print(name, 'two')],
    [`${name} exits`, () => world.exit(name, EXIT_CODE)],
  ]
  const spawnAnswered: Step = [
    `${name} spawn answered`,
    () => {
      homeSessionId = world.spawnAnswered(name)
    },
  ]
  const ends = () => world.ended.filter(end => end.homeSessionId === homeSessionId)
  const isTruncated = () => world.homeHub.snapshotSession(homeSessionId).truncated
  const describeEnds = () =>
    `${name} ended as ${JSON.stringify(ends().map(({ exitCode, output }) => ({ exitCode, output })))}` +
    `, truncated ${isTruncated()}`
  const endedOnce = () => ends().length === 1 && ends()[0]!.exitCode === EXIT_CODE
  const isComplete = (output = 'one two') => ends()[0]?.output === output && !isTruncated()
  return { program, spawnAnswered, endedOnce, isComplete, isTruncated, describeEnds }
}

const attachArrives = (world: RemoteSessionWorld): Step => ['attach arrives', world.requestsArrive]

const connectionLoss = (world: RemoteSessionWorld): Step[] => [
  ['replies get lost', world.repliesGetLost],
  ['link drops', world.linkDrops],
  ['link is back', world.linkIsBack],
  ['attach arrives again', world.requestsArrive],
]

describe('a short session on a remote Worker', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('ends at home once and with all its output, in every order of its messages', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      return {
        sequences: [short.program, [short.spawnAnswered, attachArrives(world)]],
        problem: () => (short.endedOnce() && short.isComplete() ? null : short.describeEnds()),
      }
    })
    expect(result).toEqual({ played: 10, wrong: 0, examples: [] })
  })

  it('does so when the connection is lost and comes back at any moment', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      return {
        sequences: [
          short.program,
          [short.spawnAnswered, attachArrives(world)],
          connectionLoss(world),
        ],
        problem: () => (short.endedOnce() && short.isComplete() ? null : short.describeEnds()),
      }
    })
    expect(result).toEqual({ played: 1260, wrong: 0, examples: [] })
  }, 120_000)

  it('does so when a new connection opens while the old one is still closing', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      return {
        sequences: [
          short.program.slice(1),
          [short.spawnAnswered, attachArrives(world)],
          [
            ['stream is closing', world.streamIsClosing],
            ['home writes', () => world.write(CONCURRENT_SESSION)],
            ['attach arrives again', world.requestsArrive],
            ['stream is closed', world.streamIsClosed],
          ],
        ],
        problem: () => (short.endedOnce() && short.isComplete('two') ? null : short.describeEnds()),
      }
    })
    expect(result).toEqual({ played: 420, wrong: 0, examples: [] })
  }, 120_000)

  it('does so when the remote Worker has no address for a while', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      return {
        sequences: [
          short.program.slice(1),
          [short.spawnAnswered, attachArrives(world)],
          [
            ['tunnel drops', world.tunnelDrops],
            ['reconnect is due', world.reconnectIsDue],
            ['tunnel is back', world.linkIsBack],
            ['attach arrives again', world.requestsArrive],
          ],
        ],
        problem: () => (short.endedOnce() && short.isComplete('two') ? null : short.describeEnds()),
      }
    })
    expect(result).toEqual({ played: 420, wrong: 0, examples: [] })
  }, 120_000)

  it('does so when it opens the connection, which attaches it twice', async () => {
    const world = await createRemoteSessionWorld()
    try {
      const short = shortSession(world)
      short.program.forEach(([, step]) => step())
      short.spawnAnswered[1]()
      await world.settle()
      expect(short.describeEnds()).toBe(
        'short ended as [{"exitCode":7,"output":"one two"}], truncated false',
      )
      expect(await world.reconnectAttachesEndedSession()).toBe(false)
    } finally {
      world.dispose()
    }
  })

  it('does so when two sessions end at the same time', async () => {
    const result = await playEveryOrder(async world => {
      const first = shortSession(world, 'first')
      const second = shortSession(world, 'second')
      return {
        sequences: [
          first.program.slice(1),
          second.program.slice(1),
          [first.spawnAnswered, second.spawnAnswered, attachArrives(world)],
        ],
        problem: () =>
          [first, second]
            .filter(session => !session.endedOnce() || !session.isComplete('two'))
            .map(session => session.describeEnds())
            .join('; ') || null,
      }
    })
    expect(result).toEqual({ played: 210, wrong: 0, examples: [] })
  }, 120_000)

  it('is never a complete success when the remote Worker has forgotten the output', async () => {
    let withoutOutput = 0
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      return {
        sequences: [
          short.program,
          [short.spawnAnswered, attachArrives(world)],
          [
            ['replies get lost', world.repliesGetLost],
            [
              'link drops, session is forgotten',
              () => {
                world.linkDrops()
                world.remoteForgets('short')
              },
            ],
            ['link is back', world.linkIsBack],
          ],
        ],
        problem: () => {
          if (!world.announcedExits.has('short')) {
            return world.ended.length === 0 ? null : 'ended without an exit'
          }
          withoutOutput += short.isTruncated() ? 1 : 0
          return short.endedOnce() && (short.isComplete() || short.isTruncated())
            ? null
            : short.describeEnds()
        },
      }
    })
    expect(result).toEqual({ played: 560, wrong: 0, examples: [] })
    expect(withoutOutput).toBeGreaterThan(0)
  }, 120_000)

  it('says so when the remote Worker keeps only the end of the output', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      world.print('short', LARGE)
      world.print('short', LARGE)
      return {
        sequences: [short.program, [short.spawnAnswered, attachArrives(world)]],
        problem: () => (short.endedOnce() && short.isTruncated() ? null : short.describeEnds()),
      }
    })
    expect(result).toEqual({ played: 10, wrong: 0, examples: [] })
  })

  it('ends behind the latest screen when the replay has overflowed', async () => {
    const result = await playEveryOrder(async world => {
      const short = shortSession(world)
      // The home Worker holds the first chunk, loses the connection and asks for a snapshot.
      short.spawnAnswered[1]()
      await world.settlePromises()
      world.requestsArrive()
      world.print('short', 'first line')
      world.linkDrops()
      world.print('short', LARGE)
      world.print('short', LARGE)
      world.linkIsBack()
      await world.settlePromises()
      world.requestsArrive()
      await world.settlePromises()
      const homeSessionId = world.homeSessionId('short')
      return {
        sequences: [
          [
            ['prints the last line', () => world.print('short', 'last line')],
            ['exits', () => world.exit('short', EXIT_CODE)],
          ],
          [
            ['link drops', world.linkDrops],
            [
              'link is back, attach arrives',
              () => {
                world.linkIsBack()
                return world.settlePromises().then(world.requestsArrive)
              },
            ],
          ],
          [
            ['snapshot is taken', world.snapshotIsTaken],
            ['snapshot arrives', world.snapshotArrives],
            ['snapshot is applied', world.timePasses],
          ],
        ],
        problem: async () => {
          const [atHome, atRemote] = await world.screens(homeSessionId, 'short')
          if (atHome !== atRemote || !atHome.includes('last line')) {
            return `the screen is ${JSON.stringify(atHome)}`
          }
          return short.endedOnce() && short.isTruncated() ? null : short.describeEnds()
        },
      }
    })
    expect(result).toEqual({ played: 210, wrong: 0, examples: [] })
  }, 120_000)
})
