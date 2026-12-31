// @vitest-environment node
import { homedir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { channelForRuntimeKind, createCliIoForRuntime } from '../../../src/app/cli/profileChannel'
import { run } from '../../../src/app/cli/core/run'
import { resolveAppDataDirectory } from '../../../src/shared/runtime/profileDirectories'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('channelForRuntimeKind', () => {
  it.each([
    ['source', 'dev'],
    ['packaged', 'stable'],
    ['standalone', 'stable'],
  ] as const)('%s CLI uses the %s channel', (kind, channel) => {
    expect(channelForRuntimeKind(kind)).toBe(channel)
  })
})

describe('createCliIoForRuntime', () => {
  function stubProfileEnvironment() {
    vi.stubEnv('XDG_CONFIG_HOME', '/channels')
    vi.stubEnv('APPDATA', '/channels')
    vi.stubEnv('OPENCOVE_DEV_USE_SHARED_USER_DATA', '')
    vi.stubEnv('OPENCOVE_DEV_USER_DATA_DIR', '')
  }

  it.each([
    ['source', 'opencove-dev'],
    ['packaged', 'opencove'],
    ['standalone', 'opencove'],
  ])('a %s runtime resolves %s as the default profile', (kind, name) => {
    stubProfileEnvironment()
    const io = createCliIoForRuntime(() => ({ kind }))
    try {
      const appData = resolveAppDataDirectory(process.platform, process.env, homedir())
      const other = name === 'opencove' ? 'opencove-dev' : 'opencove'
      expect(io.defaultProfiles?.()).toEqual({
        primary: path.join(appData, name),
        others: [path.join(appData, other)],
      })
    } finally {
      io.dispose?.()
    }
  })

  it('does not resolve the runtime until a profile is needed', () => {
    const resolveRuntime = vi.fn(() => ({ kind: 'source' }))
    const io = createCliIoForRuntime(resolveRuntime)
    try {
      expect(resolveRuntime).not.toHaveBeenCalled()
      io.defaultProfiles?.()
      expect(resolveRuntime).toHaveBeenCalledOnce()
    } finally {
      io.dispose?.()
    }
  })

  describe('with a runtime that cannot be resolved', () => {
    const unsupported = () => {
      throw new Error('Unsupported CLI directory')
    }
    function quietIo() {
      const io = createCliIoForRuntime(unsupported)
      let out = ''
      io.stdout = { write: text => (out += text) }
      io.stderr = { write: () => undefined }
      return { io, out: () => out }
    }

    it('still prints help', async () => {
      const f = quietIo()
      try {
        expect(await run(['--help'], f.io)).toBe(0)
        expect(f.out()).toContain('Usage')
      } finally {
        f.io.dispose?.()
      }
    })

    it('connects through the injected variables without reading a runtime or a profile', async () => {
      const f = quietIo()
      const fetchMock = vi.fn(
        async () => new Response(JSON.stringify({ ok: true, value: { appVersion: '0.7.0' } })),
      )
      f.io.fetch = fetchMock as unknown as typeof fetch
      f.io.env = { OPENCOVE_CONTROL_URL: 'http://127.0.0.1:1', OPENCOVE_CONTROL_TOKEN: 't' }
      f.io.readTextFile = vi.fn(async () => {
        throw Error('no profile may be read')
      })
      try {
        expect(await run(['ping'], f.io)).toBe(0)
        expect(f.io.readTextFile).not.toHaveBeenCalled()
      } finally {
        f.io.dispose?.()
      }
    })

    it('fails only the command that needs the default profile', async () => {
      const f = quietIo()
      f.io.env = {}
      try {
        await expect(async () => f.io.defaultProfiles?.()).rejects.toThrow(
          'Unsupported CLI directory',
        )
      } finally {
        f.io.dispose?.()
      }
    })
  })
})
