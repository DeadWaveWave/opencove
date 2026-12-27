import type { Dirent } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const fsPromisesMock = vi.hoisted(() => ({
  readdir: vi.fn(),
  stat: vi.fn(),
  readFile: vi.fn(),
}))

const osMock = vi.hoisted(() => ({
  homedir: vi.fn(() => '/Users/tester'),
}))

vi.mock('node:fs/promises', () => ({
  default: fsPromisesMock,
}))

vi.mock('node:os', () => ({
  default: osMock,
}))

import { locateAgentResumeSessionId } from '../../../src/contexts/agent/infrastructure/cli/AgentSessionLocator'

function createFileEntry(name: string): Dirent {
  return {
    name,
    isFile: () => true,
  } as unknown as Dirent
}

function toClaudeProjectDir(cwd: string): string {
  const encodedPath = resolve(cwd).replace(/[\\/]/g, '-').replace(/:/g, '')
  return join('/Users/tester', '.claude', 'projects', encodedPath)
}

describe('locateAgentResumeSessionId', () => {
  const originalHome = process.env.HOME
  const originalUserProfile = process.env.USERPROFILE
  const originalHomeDrive = process.env.HOMEDRIVE
  const originalHomePath = process.env.HOMEPATH

  beforeEach(() => {
    vi.clearAllMocks()
    process.env.HOME = '/Users/tester'
    delete process.env.USERPROFILE
    delete process.env.HOMEDRIVE
    delete process.env.HOMEPATH
    osMock.homedir.mockReturnValue('/Users/tester')
  })

  afterEach(() => {
    process.env.HOME = originalHome
    process.env.USERPROFILE = originalUserProfile
    process.env.HOMEDRIVE = originalHomeDrive
    process.env.HOMEPATH = originalHomePath
  })

  it('does not treat the latest claude jsonl filename as session ownership', async () => {
    const cwd = '/Users/tester/Development/cove'
    const startedAtMs = 1_707_000_000_000
    const projectDir = toClaudeProjectDir(cwd)
    const latestFile = join(projectDir, 'agent-a5170af.jsonl')

    fsPromisesMock.readdir.mockResolvedValue([
      createFileEntry('agent-a5170af.jsonl'),
      createFileEntry('agent-legacy.jsonl'),
    ])

    fsPromisesMock.stat.mockImplementation(async (filePath: string) => {
      if (filePath === latestFile) {
        return { mtimeMs: startedAtMs + 150 }
      }

      return { mtimeMs: startedAtMs + 50 }
    })

    const sessionId = await locateAgentResumeSessionId({
      provider: 'claude-code',
      cwd,
      startedAtMs,
      timeoutMs: 10,
    })

    expect(sessionId).toBeNull()
  })

  it('does not infer ownership from a single uuid-style claude filename', async () => {
    const cwd = '/Users/tester/Development/cove'
    const startedAtMs = 1_707_000_000_000
    const projectDir = toClaudeProjectDir(cwd)
    const sessionId = 'c954dfa5-20a2-45eb-bfe6-1802f9b41683'
    const fileName = `${sessionId}.jsonl`
    const targetFile = join(projectDir, fileName)

    fsPromisesMock.readdir.mockResolvedValue([createFileEntry(fileName)])

    fsPromisesMock.stat.mockImplementation(async (filePath: string) => {
      if (filePath === targetFile) {
        return { mtimeMs: startedAtMs + 100 }
      }

      return { mtimeMs: startedAtMs - 20_000 }
    })

    const detected = await locateAgentResumeSessionId({
      provider: 'claude-code',
      cwd,
      startedAtMs,
      timeoutMs: 10,
    })

    expect(detected).toBeNull()
  })

  it('does not bind a claude ancestor session to a subdirectory launch', async () => {
    const workspaceRoot = '/Users/tester/Development/cove'
    const cwd = join(workspaceRoot, 'docs')
    const startedAtMs = 1_707_000_000_000
    const exactProjectDir = toClaudeProjectDir(cwd)
    const ancestorProjectDir = toClaudeProjectDir(workspaceRoot)
    const targetFile = join(ancestorProjectDir, 'ancestor-session.jsonl')

    fsPromisesMock.readdir.mockImplementation(async (directory: string) => {
      if (directory === exactProjectDir) {
        return []
      }

      if (directory === ancestorProjectDir) {
        return [createFileEntry('ancestor-session.jsonl')]
      }

      return []
    })

    fsPromisesMock.stat.mockImplementation(async (filePath: string) => {
      if (filePath === targetFile) {
        return { mtimeMs: startedAtMs + 150 }
      }

      return { mtimeMs: startedAtMs - 20_000 }
    })

    const detected = await locateAgentResumeSessionId({
      provider: 'claude-code',
      cwd,
      startedAtMs,
      timeoutMs: 10,
    })

    expect(detected).toBeNull()
  })
})
