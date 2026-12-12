import { execFile } from 'node:child_process'
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { expect, test } from '@playwright/test'
import { runCommand } from '../../../src/platform/process/runCommand'
import { withWorker, type WorkerFixture } from './fixture'
import { alive, settledNewProcesses } from './processes'
import { prepareGrantWorker } from './session-grant.helpers'
import { jsonOutput } from './terminal'

const git = promisify(execFile)
const app = 'pm-app'
const scratch = 'pm-scratch'
const rect = (index: number) => ({ x: index * 2100, y: 0, width: 2000, height: 1500 })
const reviewSpaces = ['Review', 'Existing', 'Taken', 'Unknown base', 'Unknown branch']

/**
 * Project rename/remove are configure operations: only an operator-level caller reaches them, and
 * the level applies to an agent window (a plain terminal's shell stays collaborator). The CLI runs
 * with the agent window's own session grant, captured by the provider stub, so the Worker
 * authorizes it exactly as it would an agent typing the command.
 */
async function agentGrant(worker: WorkerFixture, nodeId: string) {
  const file = join(worker.root, nodeId + '.grant.json')
  await expect
    .poll(() => readFile(file, 'utf8').catch(() => ''), { timeout: 20_000 })
    .toContain('OPENCOVE_CONTROL_TOKEN')
  return JSON.parse(await readFile(file, 'utf8')) as Record<string, string>
}

async function opencove(worker: WorkerFixture, grant: Record<string, string>, ...args: string[]) {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('OPENCOVE_')),
  )
  const result = await runCommand(
    process.execPath,
    [resolve('out/cli/opencove.mjs'), ...args],
    worker.workspace,
    { env: { ...env, ...grant }, timeoutMs: 60_000, captureMaxBytes: 1024 * 1024 },
  )
  // The same shape the terminal framing yields: output, then the exit status.
  return `${result.stdout}${result.stderr}\nexit=${result.exitCode}`
}

function failure(output: string) {
  const compact = output.replaceAll('\n', '')
  const exit = Number(compact.match(/\bexit=(\d+)\b/)?.[1])
  const start = compact.indexOf('{"error"')
  expect(start, `Expected a CLI error in: ${output}`).toBeGreaterThanOrEqual(0)
  return { exit, error: JSON.parse(compact.slice(start, compact.lastIndexOf('}') + 1)).error }
}

async function createRepository(path: string) {
  const run = (...args: string[]) => git('git', args, { cwd: path })
  await run('init', '-b', 'main')
  await run('config', 'user.email', 'test@example.com')
  await run('config', 'user.name', 'OpenCove Test')
  await writeFile(join(path, 'README.md'), '# app\n')
  await run('add', '.')
  await run('commit', '-m', 'init')
  await run('checkout', '-b', 'feature')
  await writeFile(join(path, 'feature.txt'), 'feature\n')
  await run('add', '.')
  await run('commit', '-m', 'feature work')
  await run('branch', 'topic', 'main')
  await run('checkout', 'main')
}

test('project rename, get and remove, and worktree create --base/--branch, through the real CLI', async () => {
  test.skip(process.platform === 'win32', 'The POSIX shell framing is used here')
  test.setTimeout(240_000)
  await withWorker(
    async worker => {
      const scratchPath = join(worker.root, 'scratch')
      await mkdir(scratchPath)
      await createRepository(worker.workspace)
      const seeded = await worker.invoke<{ ok: boolean }>('sync.writeWorkspaceStateRaw', {
        raw: JSON.stringify({
          formatVersion: 1,
          activeWorkspaceId: app,
          settings: {},
          workspaces: [
            {
              id: app,
              name: 'App',
              path: worker.workspace,
              activeSpaceId: null,
              nodes: [],
              spaces: reviewSpaces.map((name, index) => ({
                id: `pm-space-${index}`,
                name,
                directoryPath: worker.workspace,
                nodeIds: [],
                rect: rect(index),
              })),
            },
            {
              id: scratch,
              name: 'Scratch',
              path: scratchPath,
              activeSpaceId: null,
              nodes: [],
              spaces: [],
            },
          ],
        }),
      })
      expect(seeded.ok).toBe(true)
      for (const [projectId, rootPath] of [
        [app, worker.workspace],
        [scratch, scratchPath],
      ]) {
        await worker.invoke('mount.create', {
          projectId,
          endpointId: 'local',
          rootPath,
          name: 'Local',
        })
      }
      const runner = await worker.createTerminal(app, 'agent')
      const grant = await agentGrant(worker, runner.nodeId)
      const before = new Set(await worker.liveProcesses())
      const victim = await worker.createTerminal(scratch)
      const victimPids = await settledNewProcesses(() => worker.liveProcesses(), before)
      expect(victimPids.length, 'the scratch terminal owns a process').toBeGreaterThan(0)
      const cli = (_label: string, ...args: string[]) => opencove(worker, grant, ...args)
      // Failures are JSON on stderr only with -o json.
      const fails = (label: string, ...args: string[]) => cli(label, ...args, '-o', 'json')

      // Rename: by name, trimmed, then the same name is a no-op.
      const renamed = jsonOutput(
        await cli('RENAME', 'project', 'rename', '--project', 'Scratch', '--name', ' Sandbox '),
      )
      expect(renamed).toMatchObject({
        changed: true,
        id: scratch,
        name: 'Sandbox',
        previousName: 'Scratch',
        warnings: [],
      })
      const again = jsonOutput(
        await cli('RENAME_SAME', 'project', 'rename', '--project', scratch, '--name', 'Sandbox'),
      )
      expect(again).toMatchObject({ changed: false, revision: renamed.revision })

      const got = jsonOutput(await cli('GET', 'project', 'get', '--project', 'Sandbox'))
      expect(got).toMatchObject({
        id: scratch,
        name: 'Sandbox',
        spaces: 0,
        nodes: { total: 1, byKind: { terminal: 1 }, rootCanvas: 1 },
        mounts: [{ rootPath: scratchPath, endpointId: 'local' }],
      })

      // Dry run reports and writes nothing.
      const dry = jsonOutput(
        await cli('DRY', 'project', 'remove', '--project', 'Sandbox', '--dry-run'),
      )
      expect(dry).toMatchObject({
        changed: true,
        dryRun: true,
        revision: again.revision,
        scope: {
          spaces: 0,
          nodes: { total: 1, byKind: { terminal: 1 } },
          sessions: [{ nodeId: victim.nodeId, sessionId: victim.sessionId }],
          mounts: [{ rootPath: scratchPath }],
          containsCaller: false,
        },
      })
      expect(victimPids.filter(alive)).toEqual(victimPids)
      const listed = async () =>
        (
          jsonOutput(await cli('LIST', 'project', 'list', '--fields', 'projects.id')) as {
            projects: { id: string }[]
          }
        ).projects.map(project => project.id)
      expect(await listed()).toEqual([app, scratch])

      // The caller's own project is refused, with nothing changed.
      const refused = failure(await fails('SELF', 'project', 'remove', '--project', '@self'))
      expect(refused.exit).toBe(2)
      expect(refused.error).toMatchObject({
        code: 'common.invalid_input',
        details: { reason: 'including_self_required' },
      })
      expect(refused.error.message).toContain('contains your own node')
      expect(refused.error.message).toContain('Nothing was changed')
      expect(refused.error.next).toEqual([
        'opencove project remove --project "@self" -o json --including-self',
      ])
      expect(await listed()).toEqual([app, scratch])

      // Removal drops the project and stops its terminal.
      const removed = jsonOutput(await cli('REMOVE', 'project', 'remove', '--project', 'Sandbox'))
      expect(removed).toMatchObject({
        changed: true,
        dryRun: false,
        id: scratch,
        activeProjectId: app,
        runtimeCleanup: { attempted: true, ok: true, failed: [] },
      })
      expect(await listed()).toEqual([app])
      await expect.poll(() => victimPids.filter(alive), { timeout: 20_000 }).toEqual([])
      await expect(worker.invoke('node.get', { nodeId: victim.nodeId }, 'query')).rejects.toThrow(
        /node\.not_found/,
      )
      await expect(stat(scratchPath), 'files on disk stay').resolves.toBeTruthy()
      expect(
        failure(await fails('GONE', 'project', 'rename', '--project', scratch, '--name', 'X')).exit,
      ).toBe(1)

      // worktree create --base starts the new branch at another branch.
      const based = jsonOutput(
        await cli('BASE', 'worktree', 'create', '--space', 'Review', '--base', 'feature'),
      ) as { worktree: { path: string; branch: string }; spaceName: string }
      expect(based.worktree.branch).toBe('review')
      await expect(stat(join(based.worktree.path, 'feature.txt'))).resolves.toBeTruthy()

      // --branch checks out an existing branch; a second checkout of it is refused.
      const existing = jsonOutput(
        await cli('EXISTING', 'worktree', 'create', '--space', 'Existing', '--branch', 'topic'),
      ) as { worktree: { branch: string }; spaceName: string }
      expect(existing).toMatchObject({ worktree: { branch: 'topic' }, spaceName: 'topic' })
      const taken = failure(
        await fails('TAKEN', 'worktree', 'create', '--space', 'Taken', '--branch', 'topic'),
      )
      expect(taken.exit).toBe(1)
      expect(taken.error.message).toContain('already checked out')

      const badBase = failure(
        await fails('BAD_BASE', 'worktree', 'create', '--space', 'Unknown base', '--base', 'nope'),
      )
      expect(badBase.exit).toBe(1)
      expect(badBase.error.message).toContain('Base "nope" is not a branch, tag or commit')
      const badBranch = failure(
        await fails(
          'BAD_BRANCH',
          'worktree',
          'create',
          '--space',
          'Unknown branch',
          '--branch',
          'nope',
        ),
      )
      expect(badBranch.exit).toBe(1)
      expect(badBranch.error.message).toContain('Branch "nope" does not exist')
      const both = failure(
        await fails(
          'BOTH',
          'worktree',
          'create',
          '--space',
          'Taken',
          '--branch',
          'a',
          '--base',
          'b',
        ),
      )
      expect(both.exit).toBe(2)
      // The refused spaces are still bound to the project root.
      const spaces = jsonOutput(
        await cli('SPACES', 'space', 'list', '--fields', 'spaces.name,spaces.directoryPath'),
      ) as { spaces: { name: string; directoryPath: string }[] }
      for (const name of ['Taken', 'Unknown base', 'Unknown branch']) {
        expect(spaces.spaces.find(space => space.name === name)?.directoryPath).toBe(
          worker.workspace,
        )
      }
    },
    { prepare: prepareGrantWorker },
  )
})
