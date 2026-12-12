import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { NodeControlAppState } from '../../../src/contexts/workspace/application/nodeControl/nodeControlState'
import {
  MAIN,
  callerForNode,
  prepareRequestWorker,
  projectId,
  rect,
  startAgent,
} from './agent-requests.helpers'
import { withWorker, type WorkerFixture } from './fixture'

test.setTimeout(120_000)

const OTHER = 'request-other-project'

/** A Worker with the agent's project (Space "Main") and another project (Spaces "Main" and "Elsewhere"). */
async function withTwoProjects(run: (worker: WorkerFixture) => Promise<void>) {
  await withWorker(
    async worker => {
      const otherPath = join(worker.root, 'other')
      await mkdir(otherPath)
      const space = (id: string, name: string, directoryPath: string, x: number) => ({
        id,
        name,
        directoryPath,
        nodeIds: [],
        rect: rect(x, 0, 2000, 1200),
      })
      const seeded = await worker.invoke<{ ok: boolean }>('sync.writeWorkspaceStateRaw', {
        raw: JSON.stringify({
          formatVersion: 1,
          activeWorkspaceId: projectId,
          settings: { agentControlLevel: 'collaborator', defaultProvider: 'claude-code' },
          workspaces: [
            {
              id: projectId,
              name: 'Own',
              path: worker.workspace,
              activeSpaceId: null,
              nodes: [],
              spaces: [space(MAIN, 'Main', worker.workspace, 0)],
            },
            {
              id: OTHER,
              name: 'Other',
              path: otherPath,
              activeSpaceId: null,
              nodes: [],
              spaces: [
                space('other-main', 'Main', otherPath, 0),
                space('other-elsewhere', 'Elsewhere', otherPath, 2400),
              ],
            },
          ],
        }),
      })
      expect(seeded.ok).toBe(true)
      for (const [id, rootPath] of [
        [projectId, worker.workspace],
        [OTHER, otherPath],
      ]) {
        await worker.invoke('mount.create', {
          projectId: id,
          endpointId: 'local',
          rootPath,
          name: 'Local',
        })
      }
      await run(worker)
    },
    { agentSessionScenario: 'claude-prompt-strict', prepare: prepareRequestWorker },
  )
}

async function nodesByProject(worker: WorkerFixture) {
  const { state } = await worker.invoke<{ state: NodeControlAppState }>('sync.state', null, 'query')
  return Object.fromEntries(
    state.workspaces.map(workspace => [workspace.id, workspace.nodes.map(node => node.title)]),
  )
}

test('"Put a note in Elsewhere": a Collaborator agent cannot reach another project by Space name', async () => {
  await withTwoProjects(async worker => {
    const agent = await startAgent(worker, {
      title: 'Builder',
      spaceId: MAIN,
      frame: rect(40, 40, 700, 500),
    })
    const cli = await callerForNode(worker, agent.nodeId)

    // The command looks only in the caller's project, where there is no such Space.
    const missing = await cli.run(['node', 'create', 'note', '--space-name', 'Elsewhere'])
    expect(missing.status, missing.stderr).toBe(1)
    expect(missing.error()).toMatchObject({ code: 'space.not_found' })

    // The same request with no project at all, as `api call` sends it: the Worker resolves the
    // Space in the other project and refuses it.
    const refused = await cli.run([
      'api',
      'call',
      'node.create',
      '--input',
      JSON.stringify({ kind: 'note', space: { kind: 'spaceName', name: 'Elsewhere' } }),
    ])
    expect(refused.status, refused.stderr).toBe(4)
    expect(refused.error()).toMatchObject({ code: 'common.forbidden' })
    expect(refused.error().message).toContain('targets another project')
    expect(refused.error().message).toContain('Nothing was changed.')
    expect((await nodesByProject(worker))[OTHER]).toEqual([])

    // Both projects have a Space named "Main": the agent's own project is the answer, with or
    // without the project the command adds.
    for (const args of [
      ['node', 'create', 'note', '--space-name', 'Main', '--title', 'Progress'],
      [
        'api',
        'call',
        'node.create',
        '--input',
        JSON.stringify({
          kind: 'note',
          title: 'Review',
          space: { kind: 'spaceName', name: 'Main' },
        }),
      ],
    ]) {
      const created = await cli.run(args)
      expect(created.status, created.stderr).toBe(0)
      expect(created.json()).toMatchObject({ projectId, spaceId: MAIN })
    }
    const after = await nodesByProject(worker)
    expect(after[projectId]).toEqual(expect.arrayContaining(['Progress', 'Review']))
    expect(after[OTHER]).toEqual([])
  })
})
