import { expect, it, vi } from 'vitest'
import { resolveConnection } from '../../../src/app/cli/core/context'
import type { CliIo } from '../../../src/app/cli/core/io'
function fixture(worker = false) {
  const readTextFile = vi.fn(async (file: string) => {
    expect(file.startsWith('/isolated/')).toBe(true)
    if (worker !== file.endsWith('worker-control-surface.json')) {
      throw Error('ENOENT')
    }
    return JSON.stringify({
      version: 1,
      pid: 4242,
      hostname: '127.0.0.1',
      port: 4312,
      token: 'token',
      createdAt: '2026-04-26T02:10:00Z',
    })
  })
  const io: CliIo = {
    env: { OPENCOVE_USER_DATA_DIR: '/isolated' },
    readTextFile,
    readStdinText: async () => '',
    now: Date.now,
    fetch: vi.fn(),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    isProcessAlive: () => true,
    defaultProfiles: () => ({ primary: '/must-not-read', others: [] }),
  }
  return { io, readTextFile }
}
it.each([false, true])('resolves explicit profile including worker fallback %s', async worker => {
  const f = fixture(worker)
  expect(await resolveConnection({}, f.io)).toMatchObject({
    endpoint: 'http://127.0.0.1:4312',
    token: 'token',
  })
  expect(f.readTextFile).toHaveBeenCalledTimes(2)
})
it('does not fall back outside an explicit profile when files are missing', async () => {
  const f = fixture()
  f.readTextFile.mockRejectedValue(Error('ENOENT'))
  await expect(resolveConnection({}, f.io)).rejects.toMatchObject({ exitCode: 3 })
  expect(f.readTextFile).toHaveBeenCalledTimes(2)
})

function profileFiles(files: Record<string, unknown>) {
  const live = (port: number, startedBy = 'cli') => ({
    version: 1,
    pid: 4242,
    hostname: '127.0.0.1',
    port,
    token: 'secret-token',
    createdAt: '2026-04-26T02:10:00Z',
    startedBy,
  })
  const readTextFile = vi.fn(async (file: string) => {
    if (file in files) {
      return JSON.stringify(live(files[file] as number))
    }
    throw Error('ENOENT')
  })
  const io: CliIo = {
    env: {},
    readTextFile,
    readStdinText: async () => '',
    now: Date.now,
    fetch: vi.fn(),
    stdout: { write: vi.fn() },
    stderr: { write: vi.fn() },
    isProcessAlive: () => true,
    defaultProfiles: () => ({ primary: '/primary', others: ['/other'] }),
  }
  return io
}
it('fails with exit 3 and names the other profile when only it is live, without tokens', async () => {
  const io = profileFiles({ '/other/worker-control-surface.json': 4400 })
  const error = await resolveConnection({}, io).then(
    () => null,
    caught => caught,
  )
  expect(error).toMatchObject({ code: 'context.unreachable', exitCode: 3 })
  expect(error.message).toBe('OpenCove is not running for profile /primary.')
  expect(error.hint).toContain('A Worker is running for /other.')
  expect(error.hint).toContain('--user-data "/other"')
  expect(error.details).toEqual({
    profiles: ['/primary'],
    running: [{ userData: '/other', pid: 4242, startedBy: 'cli' }],
  })
  expect(JSON.stringify(error.details)).not.toContain('token')
})
it('connects to the primary profile and never reads another profile when it is live', async () => {
  const io = profileFiles({
    '/primary/worker-control-surface.json': 4300,
    '/other/worker-control-surface.json': 4400,
  })
  expect(await resolveConnection({}, io)).toMatchObject({ endpoint: 'http://127.0.0.1:4300' })
  for (const [file] of (io.readTextFile as ReturnType<typeof vi.fn>).mock.calls) {
    expect(String(file).startsWith('/primary/')).toBe(true)
  }
})
it('lets inside-OpenCove variables win without reading any profile', async () => {
  const io = profileFiles({ '/primary/worker-control-surface.json': 4300 })
  io.env = { OPENCOVE_CONTROL_URL: 'http://127.0.0.1:9', OPENCOVE_CONTROL_TOKEN: 'injected' }
  io.defaultProfiles = vi.fn(io.defaultProfiles)
  expect(await resolveConnection({}, io)).toEqual({
    endpoint: 'http://127.0.0.1:9',
    token: 'injected',
  })
  expect(io.defaultProfiles).not.toHaveBeenCalled()
  expect(io.readTextFile).not.toHaveBeenCalled()
})
