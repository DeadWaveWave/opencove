import { expect, test } from '@playwright/test'
import { MAIN, argvOfNext, note, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Delete the notes called Scratch": a list that left one out says how to list them all', async () => {
  await withAgentRequest(
    {
      nodes: [
        note('note-scratch-main', 'Scratch', 800, 40, 'First draft'),
        note('note-scratch-review', 'Scratch', 2440, 40, 'Second draft'),
      ],
      mainNodeIds: ['note-scratch-main'],
      reviewNodeIds: ['note-scratch-review'],
    },
    async ({ cli }) => {
      const here = await cli.run(['note', 'list'])
      expect(here.status, here.stderr).toBe(0)
      const scoped = here.json()
      expect(scoped).toMatchObject({ scope: { space: { id: MAIN } }, elsewhere: 1 })
      expect((scoped.nodes as { id: string }[]).map(row => row.id)).toEqual(['note-scratch-main'])
      expect(scoped.next).toEqual(['opencove note list --project "@self"'])

      const wide = await cli.run(argvOfNext((scoped.next as string[])[0]))
      expect(wide.status, wide.stderr).toBe(0)
      const all = wide.json()
      expect(all).toMatchObject({ scope: { space: null }, elsewhere: 0 })
      expect(all).not.toHaveProperty('next')
      expect((all.nodes as { id: string }[]).map(row => row.id).toSorted()).toEqual([
        'note-scratch-main',
        'note-scratch-review',
      ])

      const guessed = await cli.run(['note', 'list', '--all'])
      expect(guessed.status).toBe(2)
      expect(JSON.parse(guessed.stderr).error).toMatchObject({
        message: 'Lists take no --all: they show every match in scope.',
        next: ['opencove note list --project "@self"'],
      })
    },
  )
})
