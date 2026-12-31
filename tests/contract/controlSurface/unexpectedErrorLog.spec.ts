// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest'
import { readIssueReportLog } from '../../../src/contexts/issueReport/infrastructure/main/issueReportLogCollector'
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
