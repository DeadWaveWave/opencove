import { describe, expect, it } from 'vitest'
import { resolveNodeScriptLaunch } from '../../../src/shared/utils/nodeScriptCommand'

describe('resolveNodeScriptLaunch', () => {
  it('prefers an explicit node override when provided', () => {
    expect(
      resolveNodeScriptLaunch('/tmp/test-agent-session-stub.mjs', ['codex', '/tmp/workspace'], {
        env: {
          OPENCOVE_TEST_NODE_EXECUTABLE: '/custom/bin/node-wrapper',
        },
        execPath: '/Applications/OpenCove.app/Contents/MacOS/OpenCove',
      }),
    ).toEqual({
      command: '/custom/bin/node-wrapper',
      args: ['/tmp/test-agent-session-stub.mjs', 'codex', '/tmp/workspace'],
    })
  })

  it('uses the current runtime when it is already Node', () => {
    expect(
      resolveNodeScriptLaunch('/tmp/test-agent-session-stub.mjs', ['codex', '/tmp/workspace'], {
        env: { npm_node_execpath: '/usr/local/bin/node' },
        execPath: '/usr/local/bin/node',
      }),
    ).toEqual({
      command: '/usr/local/bin/node',
      args: ['/tmp/test-agent-session-stub.mjs', 'codex', '/tmp/workspace'],
    })
  })

  it('throws, naming the override and the execPath, when only Electron is known', () => {
    const launch = () =>
      resolveNodeScriptLaunch('/tmp/test-agent-session-stub.mjs', ['opencode', '/tmp/workspace'], {
        env: {},
        execPath: '/Applications/OpenCove.app/Contents/MacOS/OpenCove',
      })
    expect(launch).toThrow(/OPENCOVE_TEST_NODE_EXECUTABLE/)
    expect(launch).toThrow('/Applications/OpenCove.app/Contents/MacOS/OpenCove')
  })
})
