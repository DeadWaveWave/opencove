// @vitest-environment node
import { expect, it } from 'vitest'
import { degradedReplay, probe } from './claudeDegradedReplay.helpers'

const idle = { state: 'idle', quality: 'authoritative', observation: 'standby', degraded: false }
const transcript = probe.transcript
const userIndex = (id: string) => transcript.findIndex(r => r.type === 'user' && r.promptId === id)
const busyId = probe.hooks[7].prompt_id!
const idleStart = transcript.findIndex(r => r.type === 'queue-operation')
const busyStart = userIndex(busyId)
const compactStart = transcript.findIndex(r => r.subtype === 'compact_boundary')

it.each([false, true])(
  'S1: an idle background notification completes its new provider turn (enqueue read before submit=%s)',
  async earlyEnqueue => {
    const f = await degradedReplay()
    try {
      await f.ordinary('initial')
      if (earlyEnqueue) {
        await f.append(transcript.slice(idleStart, idleStart + 1))
      }
      await f.send(probe.hooks[5])
      await f.append(transcript.slice(idleStart + Number(earlyEnqueue), busyStart))
      await f.send(probe.hooks[6])
      f.tick(5001)
      const final = f.result()
      await f.ordinary()
      expect(final).toEqual(idle)
      expect(f.result()).toEqual(idle)
    } finally {
      await f.close()
    }
  },
)

it.each(['mid-tool', 'between-tools'])(
  'S2: busy notification %s is consumed in the current turn',
  async timing => {
    const f = await degradedReplay()
    try {
      await f.send(probe.hooks[7])
      const enqueue = transcript.findIndex((r, i) => i >= busyStart && r.operation === 'enqueue')
      const remove = transcript.findIndex((r, i) => i >= busyStart && r.operation === 'remove')
      await f.append(transcript.slice(busyStart, enqueue))
      for (const hook of probe.hooks.slice(8, 10)) {
        await f.send(hook)
      }
      if (timing === 'mid-tool') {
        await f.send(probe.hooks[10])
      }
      await f.append(transcript.slice(enqueue, enqueue + 1))
      if (timing === 'between-tools') {
        await f.send(probe.hooks[10])
      }
      await f.send(probe.hooks[11])
      await f.append(transcript.slice(enqueue + 1, remove))
      await f.send(probe.hooks[12])
      await f.append(transcript.slice(remove, compactStart))
      await f.send(probe.hooks[13])
      f.tick(5001)
      const final = f.result()
      await f.ordinary()
      expect(final).toEqual(idle)
      expect(f.result()).toEqual(idle)
    } finally {
      await f.close()
    }
  },
)

it.each(['manual', 'auto-quiet', 'auto-output'])(
  'S3/S4: %s compaction works without a user turn or Stop',
  async scenario => {
    const f = await degradedReplay()
    try {
      await f.ordinary('initial')
      const trigger = scenario === 'manual' ? 'manual' : 'auto'
      const priorEnd = f.runtime.registry.readFence({ sessionId: 's' })?.lastTurnEnd
      if (trigger === 'manual') {
        f.interaction()
      }
      await f.send({ ...probe.hooks[14], trigger })
      if (scenario === 'auto-output') {
        f.output('\u001b[2K\r⠋ Compacting…')
      }
      f.tick(scenario === 'manual' ? 5805 : 70855)
      const during = f.result()
      await f.send(probe.hooks[16])
      await f.send({ ...probe.hooks[17], trigger })
      const compactRecords =
        trigger === 'manual'
          ? transcript.slice(compactStart)
          : [
              ...transcript.slice(compactStart, compactStart + 2),
              { type: 'system', subtype: 'informational' },
              { type: 'system', subtype: 'away_summary' },
            ]
      await f.append(
        compactRecords.map(r =>
          'compactMetadata' in r && r.compactMetadata ? { ...r, compactMetadata: { trigger } } : r,
        ),
      )
      f.tick(5001)
      const final = f.result()
      const compactEnd = f.runtime.registry.readFence({ sessionId: 's' })?.lastTurnEnd
      await f.ordinary()
      expect(compactEnd).toEqual(priorEnd)
      expect(final).toEqual(idle)
      expect(f.result()).toEqual(idle)
      expect(during).toMatchObject({ state: 'working', quality: 'authoritative', degraded: false })
    } finally {
      await f.close()
    }
  },
)

it('S5: a local-command prelude does not poison the first ordinary turn', async () => {
  const f = await degradedReplay()
  try {
    // S5 was not captured by the probe: preserve the recorded trio shape, change only command/ids.
    await f.append(
      transcript
        .filter(
          r =>
            r.type === 'user' &&
            typeof r.message?.content === 'string' &&
            r.message.content.startsWith('<'),
        )
        .map(r => ({
          ...r,
          promptId: undefined,
          message: { content: r.message!.content.replaceAll('/compact', '/model') },
        })),
    )
    expect(f.result().degraded).toBe(false)
    await f.ordinary('first')
    const final = f.result()
    await f.ordinary()
    expect(final).toEqual(idle)
    expect(f.result()).toEqual(idle)
  } finally {
    await f.close()
  }
})

it.each(['working', 'waiting'])(
  'compaction restores an existing %s turn without completing it',
  async state => {
    const f = await degradedReplay()
    try {
      await f.send({ hook_event_name: 'UserPromptSubmit', prompt_id: 'active' })
      if (state === 'waiting') {
        await f.send({ hook_event_name: 'PermissionRequest', tool_name: 'Bash' })
      }
      const before = f.snapshot()
      await f.send({ hook_event_name: 'PreCompact', trigger: 'auto' })
      expect(f.snapshot()).toMatchObject({ state: 'working', turn: before.turn })
      await f.send({ hook_event_name: 'SessionStart', source: 'compact' })
      await f.send({ hook_event_name: 'PostCompact', trigger: 'auto' })
      expect(f.snapshot()).toMatchObject({
        state,
        turn: before.turn,
        blockedReason: before.blockedReason,
        lastEndedTurn: null,
      })
      await f.send({ hook_event_name: 'Stop', prompt_id: 'active' })
      expect(f.result()).toEqual(idle)
    } finally {
      await f.close()
    }
  },
)

it('missing compaction hooks still degrade and a fresh ordinary turn recovers', async () => {
  const f = await degradedReplay()
  try {
    await f.ordinary('initial')
    await f.send({ hook_event_name: 'PostCompact' })
    expect(f.result()).toMatchObject({ state: 'unknown', degraded: true })
    await f.ordinary('after-missing-pre')
    expect(f.result()).toEqual(idle)
    await f.send({ hook_event_name: 'PreCompact' })
    f.tick(180001)
    expect(f.result()).toMatchObject({ state: 'unknown', degraded: true })
    await f.ordinary('after-missing-post')
    expect(f.result()).toEqual(idle)
    await f.send({ hook_event_name: 'PreCompact' })
    await f.send({ hook_event_name: 'PostCompact' })
    expect(f.result()).toEqual(idle)
  } finally {
    await f.close()
  }
})
