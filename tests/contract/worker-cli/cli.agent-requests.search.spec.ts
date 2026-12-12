import { expect, test } from '@playwright/test'
import { MAIN, REVIEW, argvOfNext, note, withAgentRequest } from './agent-requests.helpers'

test.setTimeout(120_000)

test('"Where did I write something about ideas for the next release?" finds the note in the first call', async () => {
  const ideas = note('note-ideas', 'Ideas', 2420, 40, '- dark mode\n- search across notes')
  const scratch = note('note-scratch', 'Scratch', 800, 100, 'Nothing relevant')
  await withAgentRequest(
    { nodes: [ideas, scratch], reviewNodeIds: [ideas.id], mainNodeIds: [scratch.id] },
    async ({ cli }) => {
      const found = await cli.run(['search', 'ideas for the next release'])
      expect(found.status, found.stderr).toBe(0)
      expect(found.json()).toEqual({
        query: 'ideas for the next release',
        scope: { project: { id: 'request-project', name: 'CLI contract' }, space: null },
        fullMatches: 0,
        matches: [
          {
            type: 'node',
            id: ideas.id,
            kind: 'note',
            title: 'Ideas',
            spaceId: REVIEW,
            spaceName: 'Review',
            field: 'title',
            snippet: 'Ideas',
            terms: ['ideas'],
          },
        ],
        total: 1,
        truncated: false,
      })

      const none = await cli.run(['search', 'release'])
      expect(none.status, none.stderr).toBe(0)
      expect(none.json()).toMatchObject({
        matches: [],
        total: 0,
        searched: {
          fields: ['title', 'text', 'requirement', 'tags', 'url', 'command', 'path', 'name'],
          terms: ['release'],
        },
      })
      // Nothing narrowed the search, so the only wider read is the whole project's tree.
      expect(none.json().next).toEqual(['opencove tree'])
      const tree = await cli.run(argvOfNext(none.json().next[0]))
      expect(tree.status, tree.stderr).toBe(0)
      expect(tree.stdout).toContain('Ideas')

      const kinded = await cli.run(['search', 'dark mode', '--kind', 'task'])
      expect(kinded.status, kinded.stderr).toBe(0)
      expect(kinded.json().next).toEqual(["opencove search 'dark mode'", 'opencove tree'])

      const narrow = await cli.run(['search', 'dark mode', '--space', 'Main'])
      expect(narrow.status, narrow.stderr).toBe(0)
      expect(narrow.json()).toMatchObject({
        scope: { space: { id: MAIN, name: 'Main' } },
        matches: [],
        searched: { terms: ['dark', 'mode'] },
      })
      const wide = await cli.run(argvOfNext(narrow.json().next[0]))
      expect(wide.status, wide.stderr).toBe(0)
      expect(wide.json()).toMatchObject({
        scope: { space: null },
        fullMatches: 1,
        matches: [{ id: ideas.id, field: 'text', snippet: '- dark mode - search across notes' }],
      })
      expect(wide.json().matches[0]).not.toHaveProperty('terms')
    },
  )
})
