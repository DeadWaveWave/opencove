// @vitest-environment node
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { readIssueReportLog } from '../../../src/contexts/issueReport/infrastructure/main/issueReportLogCollector'
import { createMinimalState } from './controlSurfaceHttpServer.sessionStreaming.testUtils'
import { startServer } from './mountSymlinkedRoot.testUtils'

afterEach(() => vi.restoreAllMocks())

it('a Worker keeps an unexpected failure of an operation where an issue report finds it', async () => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  const server = await startServer('unexpected-error', {
    readAppState: async () => {
      throw Object.assign(new Error('private /home/user'), { code: 'EIO', syscall: 'read' })
    },
  })
  try {
    const request = { kind: 'query' as const, id: 'node.list', payload: { projectId: 'project' } }
    for (let count = 0; count < 3; count += 1) {
      // eslint-disable-next-line no-await-in-loop -- The same failure, one after the other.
      expect(await server.invoke(request)).toMatchObject({ ok: false })
    }
    const { content } = await readIssueReportLog(server.userDataPath, 'runtime-diagnostics.log')
    const lines = content.split('\n').filter(line => line.includes('unexpected-operation-error'))
    expect(lines).toHaveLength(1)
    expect(JSON.parse(lines[0]).details).toMatchObject({
      operation: 'node.list',
      error: { name: 'Error', code: 'EIO', syscall: 'read' },
    })
    expect(content).not.toContain('private')
  } finally {
    await server.dispose()
  }
})

it.each(['pty.spawn', 'pty.spawnInMount', 'session.spawnTerminal'] as const)(
  'a Worker keeps there why %s could not start a terminal',
  async id => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
    const project = await mkdtemp(join(tmpdir(), 'opencove-spawn-failure-'))
    const server = await startServer(
      'spawn-failure',
      { readAppState: async () => createMinimalState(project, 'project', 'space') },
      async () => {
        throw Object.assign(new Error(`[pty-host] spawn failed: private ${project}`), {
          code: 'EAGAIN',
          errno: -11,
          syscall: 'fork',
        })
      },
    )
    const command = async (operation: string, payload: object) =>
      await server.invoke({ kind: 'command', id: operation, payload })
    try {
      await command('workspace.approveRoot', { path: project })
      const mounted = (await command('mount.create', {
        projectId: 'other-project',
        endpointId: 'local',
        rootPath: project,
      })) as { value: { mount: { mountId: string } } }
      const payload = {
        'pty.spawn': { cwd: project, cols: 80, rows: 24 },
        'pty.spawnInMount': { mountId: mounted.value.mount.mountId },
        'session.spawnTerminal': { spaceId: 'space' },
      }[id]
      for (let count = 0; count < 2; count += 1) {
        // eslint-disable-next-line no-await-in-loop -- The same failure, one after the other.
        expect(await command(id, payload)).toMatchObject({
          ok: false,
          error: { code: 'terminal.spawn_failed' },
        })
      }

      const { content } = await readIssueReportLog(server.userDataPath, 'runtime-diagnostics.log')
      const lines = content.split('\n').filter(line => line.includes('terminal-spawn-failed'))
      expect(lines).toHaveLength(1)
      expect(JSON.parse(lines[0])).toMatchObject({
        source: 'control-surface',
        level: 'error',
        details: {
          stage: 'spawn',
          name: 'Error',
          code: 'EAGAIN',
          errno: -11,
          syscall: 'fork',
          ptyHost: 'spawn failed',
        },
      })
      expect(content).not.toContain('private')
      expect(content).not.toContain(project)
    } finally {
      await server.dispose()
      await rm(project, { recursive: true, force: true })
    }
  },
)
