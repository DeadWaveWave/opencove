// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { identityFixture, project, space } from './cliIdentity.helpers'

function fixture() {
  const f = identityFixture()
  f.values['worktree.list'] = {
    projectId: project.id,
    repoPath: '/repo',
    worktreesRoot: '/trees',
    worktrees: [
      { path: '/repo', head: '0123456789abcdef', branch: 'main' },
      { path: '/trees/review', head: 'fedcba9876543210', branch: 'review' },
      { path: '/trees/old', head: null, branch: null },
    ],
  }
  f.values['space.list'] = {
    projectId: project.id,
    spaces: [
      { ...space, id: 'space-main', name: 'Main', directoryPath: '/repo' },
      { ...space, id: 'space-plain', name: 'Ideas', directoryPath: '' },
      { ...space, id: 'space-review', name: 'Review', directoryPath: '/trees/review/' },
    ],
  }
  return f
}

it('names the Spaces whose folder is each worktree; the main checkout lists the project-folder Spaces', async () => {
  const f = fixture()
  expect(await run(['worktree', 'list'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).worktrees).toEqual([
    {
      path: '/repo',
      head: '0123456789abcdef',
      branch: 'main',
      spaces: [
        { id: 'space-main', name: 'Main' },
        { id: 'space-plain', name: 'Ideas' },
      ],
    },
    {
      path: '/trees/review',
      head: 'fedcba9876543210',
      branch: 'review',
      spaces: [{ id: 'space-review', name: 'Review' }],
    },
    { path: '/trees/old', head: null, branch: null, spaces: [] },
  ])
  expect(f.requests.filter(r => r.id === 'space.list').map(r => r.payload)).toEqual([
    { projectId: project.id },
  ])
})

it('-o table prints BRANCH, SPACE, PATH and a short HEAD with a count footer', async () => {
  const f = fixture()
  expect(await run(['worktree', 'list', '-o', 'table'], f.io)).toBe(0)
  expect(f.out()).toBe(
    [
      'BRANCH  SPACE        PATH           HEAD',
      'main    Main, Ideas  /repo          0123456',
      'review  Review       /trees/review  fedcba9',
      '-       -            /trees/old     -',
      '3 worktrees',
      '',
    ].join('\n'),
  )
})

it('--fields reaches the Space names', async () => {
  const f = fixture()
  expect(await run(['worktree', 'list', '--fields', 'branch,spaces.name'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).worktrees[1]).toEqual({
    branch: 'review',
    spaces: [{ name: 'Review' }],
  })
})
