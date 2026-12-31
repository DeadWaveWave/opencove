// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { grantTargetRefusalDetails } from '../../../src/shared/errors/grantTargetRefusal'
import { run } from '../../../src/app/cli/core/run'
import { who } from './cliIdentity.helpers'
import { restartCarriesForTests } from '../../../src/app/cli/commands/terminalRestart'
import {
  ENDED,
  NEAR_FRAME,
  NEW,
  OLD,
  OLD_FRAME,
  STARTED,
  failure,
  fixture,
  terminalNode,
} from './cliTerminalRestart.helpers'

describe('terminal restart', () => {
  it('stops, starts the same command next to it, deletes the old one and takes its frame', async () => {
    const f = fixture()
    expect(await run(['terminal', 'restart', '--node', OLD], f.io)).toBe(0)
    expect(f.steps()).toEqual([
      'node.delete(dryRun)',
      'session.stopNode',
      'node.create',
      'node.delete',
      'node.update',
    ])
    const payload = (id: string, real = true) =>
      f.requests.find(r => r.id === id && (!real || !r.payload.dryRun))?.payload
    expect(payload('session.stopNode')).toEqual({ nodeId: OLD, sessionId: 'session-old' })
    // `replaces` lets the Worker refuse a second restart of the same terminal before it starts;
    // `attemptId` lets this restart, asked again, get back the terminal it started.
    expect(payload('node.create')).toEqual({
      kind: 'terminal',
      near: { nodeId: OLD, target: 'reference-container' },
      replaces: OLD,
      attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      title: 'Dev server',
      data: { shell: '/bin/sh', command: 'npm run dev', profileId: 'bash' },
    })
    expect(payload('node.delete')).toEqual({ nodeId: OLD })
    expect(payload('node.update')).toEqual({
      kind: 'terminal',
      nodeId: NEW,
      frame: OLD_FRAME,
      labelColorOverride: 'blue',
    })
    // The shape terminal run returns, plus replaced.
    expect(JSON.parse(f.out())).toEqual({
      changed: true,
      revision: 10,
      node: { id: NEW, title: 'Dev server', projectId: who.projectId, spaceId: who.spaceId },
      sessionId: 'session-new',
      state: 'running',
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm run dev',
      shell: '/bin/sh',
      profile: 'bash',
      cwd: '/repo',
      pushed: [],
      replaced: {
        nodeId: OLD,
        state: 'exited',
        stopped: true,
        exitCode: null,
        outputTail: ['up 101'],
        cwd: '/repo',
      },
      warnings: [],
    })
    expect(f.err()).toContain(
      `Restarted "Dev server": "npm run dev" runs again in new terminal ${NEW}, which took the place of ${OLD}.`,
    )
  })

  it('does not stop a terminal that already exited and reports its exit code', async () => {
    const f = fixture({ old: { state: 'exited', exitCode: 3, endedAt: ENDED } })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'node.create', 'node.delete', 'node.update'])
    expect(JSON.parse(f.out()).replaced).toMatchObject({ state: 'exited', exitCode: 3 })
  })

  it('prints only the new node ID with -q', async () => {
    const f = fixture()
    expect(await run(['terminal', 'restart', OLD, '-q'], f.io)).toBe(0)
    expect(f.out()).toBe(`${NEW}\n`)
    expect(f.err()).not.toContain('Restarted')
  })

  it('--until waits on the new terminal, as terminal run does', async () => {
    const f = fixture()
    expect(
      await run(['terminal', 'restart', OLD, '--until', 'output:up', '-o', 'json'], f.io),
    ).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({
      node: { id: NEW },
      state: 'running',
      matched: 'up 202',
      replaced: { outputTail: ['up 101'] },
    })
  })

  it('--until times out with exit 124 and a wait on the new terminal in next', async () => {
    const f = fixture({ newScreen: 'starting\r\n' })
    expect(
      await run(
        ['terminal', 'restart', OLD, '--until', 'output:ready', '--timeout', '300ms', '-o', 'json'],
        f.io,
      ),
    ).toBe(124)
    expect(f.error()).toMatchObject({
      code: 'terminal.wait_timeout',
      next: [`opencove terminal wait --node ${NEW} --until output:ready`],
    })
  })

  it('keeps a quiet condition in the printed continuation and in next', async () => {
    const f = fixture({ newScreen: 'starting\r\n' })
    expect(
      await run(
        ['terminal', 'restart', OLD, '--until', 'quiet:2s', '--timeout', '300ms', '-o', 'json'],
        f.io,
      ),
    ).toBe(124)
    const resume = `opencove terminal wait --node ${NEW} --until quiet:2s`
    expect(f.error()).toMatchObject({ code: 'terminal.wait_timeout', next: [resume] })
    expect(f.err()).toContain(`continue with: ${resume} (`)
  })

  it('--dry-run sends only reads and the delete preview, and reports the old terminal', async () => {
    const f = fixture()
    expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
    expect(f.steps()).toEqual(['node.delete(dryRun)'])
    expect(JSON.parse(f.out())).toEqual({
      dryRun: true,
      changed: true,
      node: { id: OLD, title: 'Dev server', projectId: who.projectId, spaceId: who.spaceId },
      sessionId: 'session-old',
      state: 'running',
      exitCode: null,
      startedAt: STARTED,
      endedAt: null,
      command: 'npm run dev',
      // Recorded, not typed by the caller: shown before they run again.
      shell: '/bin/sh',
      profile: 'bash',
      cwd: '/repo',
      replaced: {
        nodeId: OLD,
        state: 'running',
        exitCode: null,
        outputTail: ['up 101'],
        cwd: '/repo',
      },
      warnings: [],
    })
    // The one dry-run sentence names the command that would run again and what happens first.
    expect(f.err()).toBe(
      'Dry run: would stop terminal "Dev server" and run "npm run dev" in shell "/bin/sh" again in a new terminal that takes its place. Nothing was changed.\n',
    )
  })

  it('--dry-run on an ended terminal says only that its command would run again', async () => {
    // No recorded shell (the default one): the sentence names none.
    const f = fixture({ old: { state: 'exited', exitCode: 3, endedAt: ENDED, shell: undefined } })
    expect(await run(['terminal', 'restart', OLD, '--dry-run'], f.io)).toBe(0)
    expect(f.err()).toBe(
      'Dry run: would run "npm run dev" again in a new terminal that takes the place of terminal "Dev server". Nothing was changed.\n',
    )
  })

  describe('the directory the new terminal starts in', () => {
    /** The old terminal, as node get reports it, with its own Space (null: the root canvas). */
    const oldIn = (spaceId: string | null, executionDirectory = '/repo') => ({
      'node.get': (payload: Record<string, unknown>) =>
        payload.nodeId === OLD
          ? {
              node: {
                ...terminalNode(OLD, OLD_FRAME, {}),
                spaceId,
                data: { kind: 'terminal', profileId: 'bash', executionDirectory },
              },
            }
          : failure(404, { code: 'node.not_found', debugMessage: 'not found' }),
    })
    const spaceAt = (fields: Record<string, unknown>) => ({
      'space.get': () => ({
        projectId: who.projectId,
        activeSpaceId: who.spaceId,
        space: { id: who.spaceId, name: 'Front', nodeIds: [OLD], nodes: [], ...fields },
      }),
    })

    it('--dry-run reports the Space directory it would run in and the one it ran in', async () => {
      const f = fixture({ handlers: spaceAt({ directoryPath: '/repo/src' }) })
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        dryRun: true,
        cwd: '/repo/src',
        replaced: { nodeId: OLD, cwd: '/repo' },
        warnings: ['cwd_changes'],
      })
      expect(f.err()).toBe(
        'Dry run: would stop terminal "Dev server" and run "npm run dev" in shell "/bin/sh" again in a new terminal that takes its place, in "/repo/src" (it ran in "/repo"). Nothing was changed.\n',
      )
    })

    it('--dry-run in a Space of the same directory warns of nothing', async () => {
      const f = fixture({ handlers: spaceAt({ directoryPath: '/repo/' }) })
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        cwd: '/repo/',
        replaced: { cwd: '/repo' },
        warnings: [],
      })
      expect(f.err()).not.toContain('it ran in')
    })

    it('--dry-run takes the Space folder scope of its mount over its directory, as a launch does', async () => {
      const f = fixture({
        handlers: spaceAt({
          directoryPath: '/repo',
          targetMountId: 'mount-1',
          boundary: {
            allowedMountIds: ['mount-1'],
            scopesByMountId: { 'mount-1': { rootPath: '/repo/app', rootUri: 'file:///repo/app' } },
            allowedPluginIds: null,
            capabilities: null,
            trustLevel: null,
          },
        }),
      })
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({ cwd: '/repo/app', warnings: ['cwd_changes'] })
    })

    it('--dry-run on the root canvas reads the project’s first mount', async () => {
      const f = fixture({ handlers: oldIn(null, '/repo/src') })
      f.values['mount.list'] = {
        mounts: [
          { mountId: 'm1', rootPath: '/repo', endpointId: 'local' },
          { mountId: 'm2', rootPath: '/elsewhere', endpointId: 'local' },
        ],
      }
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        cwd: '/repo',
        replaced: { cwd: '/repo/src' },
        warnings: ['cwd_changes'],
      })
      expect(f.requests.find(r => r.id === 'mount.list')?.payload).toEqual({
        projectId: who.projectId,
      })
    })

    it('--dry-run claims no directory when the Worker does not say which', async () => {
      const f = fixture({
        handlers: { 'space.get': () => failure(500, { code: 'common.unexpected' }) },
      })
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      const result = JSON.parse(f.out())
      expect(result).toMatchObject({ cwd: null, replaced: { cwd: '/repo' }, warnings: [] })
      expect(f.err()).not.toContain('it ran in')
    })

    it('the real run reports the directory it ran in before, and warns that it changed', async () => {
      const moved = terminalNode(NEW, NEAR_FRAME, {})
      const f = fixture({
        handlers: {
          'node.create': () => ({
            revision: 8,
            projectId: who.projectId,
            spaceId: who.spaceId,
            node: { ...moved, data: { ...moved.data, executionDirectory: '/repo/src' } },
          }),
        },
      })
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        cwd: '/repo/src',
        replaced: { nodeId: OLD, cwd: '/repo' },
        warnings: ['cwd_changed'],
      })
      expect(f.err()).toContain(
        `Notice: ${NEW} runs in "/repo/src"; the old terminal ran in "/repo".`,
      )
    })
  })

  // A terminal can be moved to a Space of another computer when the folder has the same path there.
  describe('the computer the new terminal starts on', () => {
    const onEndpoint = (id: string, frame: typeof OLD_FRAME, endpointId?: string) => {
      const node = terminalNode(id, frame, {})
      return { ...node, data: { ...node.data, ...(endpointId ? { endpointId } : {}) } }
    }
    const moved = (options: { old?: string; created?: string; mounts: unknown[] }) => {
      const f = fixture({
        handlers: {
          'node.get': payload =>
            payload.nodeId === OLD
              ? { node: onEndpoint(OLD, OLD_FRAME, options.old) }
              : { node: onEndpoint(NEW, NEAR_FRAME, options.created) },
          'space.get': () => ({
            projectId: who.projectId,
            activeSpaceId: who.spaceId,
            space: {
              id: who.spaceId,
              name: 'Front',
              directoryPath: '/repo',
              targetMountId: 'here',
              nodeIds: [OLD],
              nodes: [],
            },
          }),
          'node.create': () => ({
            revision: 8,
            projectId: who.projectId,
            spaceId: who.spaceId,
            node: onEndpoint(NEW, NEAR_FRAME, options.created),
          }),
        },
      })
      f.values['mount.list'] = { mounts: options.mounts }
      f.values['endpoint.list'] = {
        endpoints: [
          { endpointId: 'local', displayName: 'Local' },
          { endpointId: 'worker-1', displayName: 'Build server' },
        ],
      }
      return f
    }
    const here = { mountId: 'here', rootPath: '/repo', endpointId: 'local' }
    const there = { mountId: 'there', rootPath: '/repo', endpointId: 'worker-1' }

    it('--dry-run names both computers when the path is the same', async () => {
      const f = moved({ old: 'worker-1', mounts: [there, here] })
      expect(await run(['terminal', 'restart', OLD, '--dry-run', '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        cwd: '/repo',
        worker: { endpointId: 'local', displayName: 'Local' },
        replaced: {
          cwd: '/repo',
          worker: { endpointId: 'worker-1', displayName: 'Build server' },
        },
        warnings: ['worker_changes'],
      })
      expect(f.err()).toBe(
        'Dry run: would stop terminal "Dev server" and run "npm run dev" in shell "/bin/sh" again in a new terminal that takes its place, on Worker "Local" (it ran on "Build server"). Nothing was changed.\n',
      )
    })

    it('the real run warns that the new terminal runs on another computer', async () => {
      const f = moved({ old: 'worker-1', created: 'local', mounts: [here] })
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
      expect(JSON.parse(f.out())).toMatchObject({
        worker: { endpointId: 'local' },
        replaced: { worker: { endpointId: 'worker-1' } },
        warnings: ['worker_changed'],
      })
      expect(f.err()).toContain(
        `Notice: ${NEW} runs on Worker "Local"; the old terminal ran on "Build server".`,
      )
    })

    it.each([
      ['on the same computer', { old: 'local', created: 'local', mounts: [here] }],
      ['when an older Worker does not say where they run', { mounts: [here] }],
      [
        'when the reads do not say in which location it starts',
        {
          old: 'worker-1',
          created: 'worker-1',
          mounts: [
            { mountId: 'other', rootPath: '/other', endpointId: 'local' },
            { mountId: 'there', rootPath: '/repo', endpointId: 'worker-1' },
          ],
        },
      ],
    ])('warns of nothing %s', async (_name, options) => {
      for (const flags of [['--dry-run'], []]) {
        const f = moved(options)
        expect(await run(['terminal', 'restart', OLD, ...flags, '-o', 'json'], f.io)).toBe(0)
        expect(JSON.parse(f.out()).warnings).toEqual([])
        expect(f.err()).not.toContain('on Worker')
      }
    })
  })

  it('names, for every fact node get reports about a terminal, whether a restart carries it', () => {
    const old = terminalNode(OLD, OLD_FRAME, {})
    const full = {
      ...old,
      status: 'running',
      exitCode: 0,
      endedAt: ENDED,
      spawnedBy: null,
      lineageDepth: 1,
      lineageStatus: 'root',
      data: { ...old.data, runtimeKind: 'posix', expectedDirectory: '/repo' },
      terminal: { ...old.terminal, stopped: true },
    }
    const facts = Object.keys(full).flatMap(key =>
      key === 'data' || key === 'terminal'
        ? Object.keys(full[key]).map(field => `${key}.${field}`)
        : [key],
    )
    const listed = Object.keys(restartCarriesForTests)
    expect(facts.filter(fact => !listed.includes(fact))).toEqual([])
    for (const reason of Object.values(restartCarriesForTests)) {
      expect(reason).toMatch(/^(carried|not carried): \S/u)
    }
  })

  it('refuses a shell without a command before anything changes', async () => {
    const f = fixture({ old: { command: null } })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({
      code: 'terminal.no_command',
      message: expect.stringContaining(
        'is a shell without a command: there is nothing to run again',
      ),
    })
    expect(f.error().next).toBeUndefined()
    expect(f.steps()).toEqual([])
  })

  it('a creation-tree refusal names terminal restart, keeps its reason and changes nothing', async () => {
    const details = grantTargetRefusalDetails('end_session', 'node.delete')
    const f = fixture({
      handlers: {
        'node.delete': () =>
          failure(403, { code: 'common.forbidden', details, debugMessage: details.message }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(4)
    const error = f.error()
    expect(error).toMatchObject({ code: 'common.forbidden', details: { reason: details.reason } })
    expect(error.message).toMatch(/^terminal restart would end a session that neither you/u)
    expect(error.message).toContain(
      'a person can also restart it in OpenCove (stop it there, then run its command again)',
    )
    expect(error.message).toMatch(/Nothing was changed\.$/u)
    expect(f.steps()).toEqual(['node.delete(dryRun)'])
  })

  it('refuses your own terminal outright before any change, saying to run it from another', async () => {
    const f = fixture({
      handlers: {
        'node.delete': payload => ({
          changed: 1,
          failed: 0,
          dryRun: true,
          requiresIncludingSelf: true,
          revision: 9,
          results: [{ target: OLD, ok: true, changed: true }],
          warnings: [],
          ...(payload.dryRun ? {} : { unexpected: true }),
        }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(2)
    expect(f.error()).toMatchObject({
      code: 'common.invalid_input',
      details: { reason: 'restart_self' },
      message: expect.stringContaining('Run terminal restart from another terminal.'),
    })
    expect(f.error().next).toBeUndefined()
    expect(f.steps()).toEqual(['node.delete(dryRun)'])
    // The option that allowed it is gone.
    expect(await run(['terminal', 'restart', OLD, '--including-self'], fixture().io)).toBe(2)
  })

  it('a failed stop tries nothing else and returns the stop’s own error', async () => {
    const f = fixture({
      handlers: {
        'session.stopNode': () =>
          failure(500, { code: 'session.stop_failed', debugMessage: 'stop failed' }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).not.toBe(0)
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode'])
  })

  it('when another restart removed the old terminal before the stop, answers superseded', async () => {
    const winner = { ...terminalNode(NEW, OLD_FRAME, {}), id: 'node-winner' }
    const f = fixture({
      handlers: {
        // The Worker looks the session up through its node, which the other restart deleted.
        'session.stopNode': () => {
          f.world.deleted = true
          return failure(404, { code: 'session.not_found' })
        },
        'node.list': () => ({ projectId: who.projectId, spaceId: who.spaceId, nodes: [winner] }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'terminal.restart_superseded',
      message: expect.stringContaining('this restart started nothing'),
      details: { reason: 'old_terminal_gone', replacedNodeId: OLD, nodeId: 'node-winner' },
      next: ['opencove terminal get --node node-winner'],
    })
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode'])
  })

  it('a failed create says the old terminal was stopped and is still there', async () => {
    const f = fixture({
      handlers: {
        'node.create': () =>
          failure(400, { code: 'common.invalid_input', debugMessage: 'no slot' }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).not.toBe(0)
    expect(f.error()).toMatchObject({
      message: expect.stringContaining(`The old terminal ${OLD} was stopped and is still there`),
      next: [
        `opencove terminal run 'npm run dev' --near ${OLD} --title 'Dev server' --shell /bin/sh --profile bash`,
      ],
    })
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode', 'node.create'])
  })

  it('when another restart already started its terminal, starts nothing and points at that one', async () => {
    const f = fixture({
      handlers: {
        // The Worker's answer to a second replacement of a terminal that is still there.
        'node.create': () =>
          failure(400, {
            code: 'node.unsupported_operation',
            details: { reason: 'already_replaced', nodeId: OLD, replacedBy: 'node-winner' },
          }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    const error = f.error()
    expect(error).toMatchObject({
      code: 'terminal.restart_superseded',
      retryable: false,
      message: `Terminal ${OLD} is already being restarted: terminal node-winner was started in its place and runs "npm run dev"; this restart started nothing.`,
      hint: `If ${OLD} is still there once that restart has ended, it was left incomplete: delete ${OLD}.`,
      details: { reason: 'restart_under_way', replacedNodeId: OLD, nodeId: 'node-winner' },
      next: ['opencove terminal get --node node-winner'],
    })
    // Nothing of this restart exists: no delete of the old terminal, no cleanup to do.
    expect(f.steps()).toEqual(['node.delete(dryRun)', 'session.stopNode', 'node.create'])
  })

  it('when another restart removed the old terminal first, says so and points at what exists now', async () => {
    const winner = { ...terminalNode(NEW, OLD_FRAME, {}), id: 'node-winner' }
    const f = fixture({
      handlers: {
        // The other restart deleted the old terminal between this one's preflight and its create.
        'node.create': () => {
          f.world.deleted = true
          return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
        },
        'node.list': () => ({ projectId: who.projectId, spaceId: who.spaceId, nodes: [winner] }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    const error = f.error()
    expect(error).toMatchObject({
      code: 'terminal.restart_superseded',
      retryable: false,
      details: { reason: 'old_terminal_gone', replacedNodeId: OLD, nodeId: 'node-winner' },
      next: ['opencove terminal get --node node-winner'],
    })
    expect(error.message).toContain(
      'terminal node-winner in its Space has its title "Dev server" and runs the same command',
    )
    expect(error.message).not.toContain('still there')
    expect(JSON.stringify(error.next)).not.toContain(OLD)
  })

  it('when the old terminal is gone and nothing took its place, points at the Space listing', async () => {
    const f = fixture({
      handlers: {
        'node.create': () => {
          f.world.deleted = true
          return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
        },
        'node.list': () => ({ projectId: who.projectId, spaceId: who.spaceId, nodes: [] }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'terminal.restart_superseded',
      next: [`opencove terminal list --space ${who.spaceId}`],
    })
  })

  describe('two restarts of one terminal: both create before either deletes', () => {
    const winner = { ...terminalNode(NEW, OLD_FRAME, {}), id: 'node-winner' }
    /** The other restart deleted the old terminal after this one created its own. */
    const raced = (cleanup: 'ok' | 'fails') =>
      fixture({
        handlers: {
          'node.delete': payload => {
            if (payload.dryRun) {
              return {
                changed: 1,
                failed: 0,
                dryRun: true,
                requiresIncludingSelf: false,
                revision: 9,
                results: [{ target: OLD, ok: true, changed: true }],
                warnings: [],
              }
            }
            if (payload.nodeId === OLD) {
              return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
            }
            return cleanup === 'ok'
              ? { changed: 1, failed: 0, dryRun: false, revision: 10, results: [], warnings: [] }
              : failure(500, { code: 'common.internal', debugMessage: 'busy' })
          },
          'node.list': () => ({
            projectId: who.projectId,
            spaceId: who.spaceId,
            nodes: [winner, terminalNode(NEW, NEAR_FRAME, {})],
          }),
        },
      })
    const deletes = (f: ReturnType<typeof fixture>) =>
      f.requests.filter(r => r.id === 'node.delete' && !r.payload.dryRun).map(r => r.payload.nodeId)

    it('the loser removes the terminal it started and answers superseded, naming the winner', async () => {
      const f = raced('ok')
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
      expect(deletes(f)).toEqual([OLD, NEW])
      const error = f.error()
      expect(error).toMatchObject({
        code: 'terminal.restart_superseded',
        retryable: false,
        details: { reason: 'old_terminal_gone', replacedNodeId: OLD, nodeId: 'node-winner' },
        next: ['opencove terminal get --node node-winner'],
      })
      expect(error.message).toContain(`this restart removed the terminal it had started (${NEW})`)
      expect(error.message).not.toContain('both exist')
      // No next names a node known to be gone (the old one, or this restart's own).
      expect(JSON.stringify(error.next)).not.toContain(OLD)
      expect(JSON.stringify(error.next)).not.toContain(NEW)
      expect(f.requests.filter(r => r.id === 'node.update')).toEqual([])
    })

    it('when removing its own terminal fails, says both copies run and deletes only its own', async () => {
      const f = raced('fails')
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
      const error = f.error()
      expect(error).toMatchObject({
        code: 'terminal.restart_superseded',
        details: { replacedNodeId: OLD, nodeId: NEW, duplicate: true },
        next: [`opencove node delete --node ${NEW}`],
      })
      expect(error.message).toContain(
        `Terminal ${OLD} is gone and terminal node-winner in its Space has its title "Dev server" and runs the same command; this restart's terminal ${NEW} also runs "npm run dev"`,
      )
      expect(JSON.stringify(error.next)).not.toContain(OLD)
    })

    it('the superseded message states no cause it does not know', async () => {
      const f = raced('ok')
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
      expect(f.error().message).toContain(
        `Terminal ${OLD} was removed before this restart could replace it: terminal node-winner in its Space has its title "Dev server" and runs the same command;`,
      )
      // The holder may be a twin that was there before: nothing says a restart made it.
      expect(f.error().message).not.toMatch(/another restart|is now terminal/u)
    })
  })

  describe('the old terminal is gone when this restart deletes it', () => {
    /** The real delete of the old terminal answers `deleteOld`; the list holds `others` and this restart's own. */
    const gone = (deleteOld: () => unknown, others: object[] = []) => {
      const f = fixture({
        handlers: {
          'node.delete': payload => {
            if (payload.dryRun) {
              return {
                changed: 1,
                failed: 0,
                dryRun: true,
                requiresIncludingSelf: false,
                revision: 9,
                results: [{ target: OLD, ok: true, changed: true }],
                warnings: [],
              }
            }
            return payload.nodeId === OLD
              ? deleteOld()
              : { changed: 1, failed: 0, dryRun: false, revision: 10, results: [], warnings: [] }
          },
          'node.list': () => ({
            projectId: who.projectId,
            spaceId: who.spaceId,
            nodes: [...others, terminalNode(NEW, NEAR_FRAME, {})],
          }),
        },
      })
      return f
    }
    const ownDeletes = (f: ReturnType<typeof fixture>) =>
      f.requests.filter(r => r.id === 'node.delete' && r.payload.nodeId === NEW)

    it('a person deleted the old terminal: keeps the new one, takes the place and warns', async () => {
      const f = gone(() => {
        f.world.deleted = true
        return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
      })
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
      expect(ownDeletes(f)).toEqual([])
      expect(f.requests.find(r => r.id === 'node.update')?.payload).toMatchObject({
        nodeId: NEW,
        frame: OLD_FRAME,
      })
      expect(JSON.parse(f.out())).toMatchObject({
        node: { id: NEW },
        warnings: ['old_removed_meanwhile'],
      })
      expect(f.err()).toContain(
        `Notice: the old terminal ${OLD} was removed by someone else meanwhile; ${NEW} took its place.`,
      )
      expect(f.err()).not.toMatch(/another restart/u)
    })

    it('a terminal with the same title but another command is not the holder', async () => {
      const unrelated = {
        ...terminalNode(NEW, OLD_FRAME, { command: 'npm test' }),
        id: 'node-unrelated',
      }
      const f = gone(() => {
        f.world.deleted = true
        return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
      }, [unrelated])
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
      expect(ownDeletes(f)).toEqual([])
      expect(JSON.parse(f.out())).toMatchObject({
        node: { id: NEW },
        warnings: ['old_removed_meanwhile'],
      })
      expect(f.out()).not.toContain('node-unrelated')
    })

    it('a list row without its run record is read to compare the command', async () => {
      const { terminal: _terminal, ...bare } = {
        ...terminalNode(NEW, OLD_FRAME, {}),
        id: 'node-winner',
      }
      const f = gone(() => {
        f.world.deleted = true
        return failure(404, { code: 'node.not_found', debugMessage: 'Node not found.' })
      }, [bare])
      const get = f.io.fetch
      f.io.fetch = async (url, init) => {
        const body = init?.body ? JSON.parse(String(init.body)) : null
        if (body?.id === 'node.get' && body.payload.nodeId === 'node-winner') {
          f.requests.push(body)
          return new Response(
            JSON.stringify({
              __opencoveControlEnvelope: true,
              ok: true,
              value: { node: { ...terminalNode(NEW, OLD_FRAME, {}), id: 'node-winner' } },
            }),
          )
        }
        return get(url, init)
      }
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
      expect(f.error()).toMatchObject({
        code: 'terminal.restart_superseded',
        details: { nodeId: 'node-winner' },
      })
      expect(ownDeletes(f)).toHaveLength(1)
    })

    it('the delete reply was lost but the old terminal is gone: success, the new one takes its place', async () => {
      const f = gone(() => {
        f.world.deleted = true
        return failure(503, { code: 'worker.unavailable', debugMessage: 'connection reset' })
      })
      expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
      expect(ownDeletes(f)).toEqual([])
      expect(f.requests.find(r => r.id === 'node.update')?.payload).toMatchObject({
        nodeId: NEW,
        frame: OLD_FRAME,
      })
      expect(JSON.parse(f.out())).toMatchObject({ node: { id: NEW }, warnings: [] })
    })
  })

  it('a failed delete exits 1 naming both terminals; the new one keeps running', async () => {
    const f = fixture({
      handlers: {
        'node.delete': payload =>
          payload.dryRun
            ? {
                changed: 1,
                failed: 0,
                dryRun: true,
                requiresIncludingSelf: false,
                revision: 9,
                results: [{ target: OLD, ok: true, changed: true }],
                warnings: [],
              }
            : failure(409, { code: 'common.conflict', debugMessage: 'changed meanwhile' }),
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(1)
    expect(f.error()).toMatchObject({
      code: 'terminal.restart_incomplete',
      message: expect.stringContaining(NEW),
      next: [`opencove node delete --node ${OLD}`],
    })
    expect(f.error().message).toContain(OLD)
    expect(f.steps()).toEqual([
      'node.delete(dryRun)',
      'session.stopNode',
      'node.create',
      'node.delete',
    ])
  })

  it('keeps the new terminal where --near put it when the layout guard refuses the move', async () => {
    const f = fixture({
      handlers: {
        'node.update': payload =>
          payload.frame
            ? failure(409, { code: 'layout.would_overlap', debugMessage: 'overlap' })
            : { changed: true, revision: 11, node: {} },
      },
    })
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(0)
    expect(JSON.parse(f.out())).toMatchObject({ warnings: ['kept_near'] })
    // The label color still follows, set alone.
    expect(f.requests.filter(r => r.id === 'node.update').at(-1)?.payload).toEqual({
      kind: 'terminal',
      nodeId: NEW,
      labelColorOverride: 'blue',
    })
  })

  it('fails with exit 5 before anything changes on a Worker without terminal run records', async () => {
    const f = fixture()
    f.values['system.operations'] = { operations: [{ id: 'node.get' }] }
    expect(await run(['terminal', 'restart', OLD, '-o', 'json'], f.io)).toBe(5)
    expect(f.steps()).toEqual([])
  })
})

describe('terminal restart: what placing the new window pushed aside', () => {
  it('says it in exactly one stderr line (cliMadeRoom.spec covers the other commands)', async () => {
    const docs = {
      id: 'web-1',
      kind: 'node',
      title: 'Docs',
      from: { x: 0, y: 0 },
      to: { x: 9, y: 0 },
    }
    const f = fixture({
      handlers: {
        'node.create': () => ({
          revision: 8,
          projectId: who.projectId,
          spaceId: who.spaceId,
          node: terminalNode(NEW, NEAR_FRAME, {}),
          pushed: [docs],
        }),
      },
    })
    expect(await run(['terminal', 'restart', OLD], f.io)).toBe(0)
    expect(
      f
        .err()
        .split('\n')
        .filter(line => line.includes('Docs')),
    ).toEqual(['Notice: made room: moved "Docs" aside.'])
  })
})
