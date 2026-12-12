import { expect, test } from '@playwright/test'
import type { ServerResponse } from 'node:http'
import {
  hasToolResult,
  lastUser,
  lastUserBlocks,
  launchRealClaude,
  prompt,
  sse,
  type MessagesRequest,
} from './agent.prompt.real-claude.helpers'

function bashToolUse(res: ServerResponse, body: MessagesRequest, id: string, command: string) {
  const usage = { input_tokens: 12, output_tokens: 4 }
  sse(res, [
    {
      type: 'message_start',
      message: {
        id: `msg_${id}`,
        type: 'message',
        role: 'assistant',
        model: body.model,
        content: [],
        stop_reason: null,
        usage,
      },
    },
    {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use', id, name: 'Bash', input: {} },
    },
    {
      type: 'content_block_delta',
      index: 0,
      delta: {
        type: 'input_json_delta',
        partial_json: JSON.stringify({ command, description: 'Run an opencove command' }),
      },
    },
    { type: 'content_block_stop', index: 0 },
    {
      type: 'message_delta',
      delta: { stop_reason: 'tool_use', stop_sequence: null },
      usage: { output_tokens: 4 },
    },
    { type: 'message_stop' },
  ])
}

function toolResultText(body: MessagesRequest): string {
  const content = lastUser(body)?.content
  if (!Array.isArray(content)) {
    return ''
  }
  return content
    .filter(block => block.type === 'tool_result')
    .map(block => JSON.stringify((block as { content?: unknown }).content ?? ''))
    .join('\n')
}

test.describe('Claude Code pre-allowed opencove commands', () => {
  test.skip(process.env.OPENCOVE_TEST_USE_REAL_AGENTS !== '1', 'Requires installed real Claude CLI')
  test.skip(process.platform === 'win32', 'POSIX real Claude fixture')

  test('runs a pre-allowed command without a permission wait and still asks for any other', async ({
    browserName: _browserName,
  }, testInfo) => {
    test.setTimeout(240_000)
    const commands = {
      RUN_ALLOWED: 'opencove tree',
      RUN_CONTROL: 'opencove terminal run "echo hi"',
    } as const
    const toolResults: Record<string, string> = {}
    let pending: keyof typeof commands | null = null
    const real = await launchRealClaude(testInfo, 'off', {
      messages: {
        onMain(res, body) {
          if (hasToolResult(body)) {
            if (pending) {
              toolResults[pending] = toolResultText(body)
              pending = null
            }
            return false
          }
          const marker = Object.keys(commands).find(key =>
            lastUserBlocks(body).some(block => block.includes(key)),
          ) as keyof typeof commands | undefined
          if (!marker) {
            return false
          }
          pending = marker
          bashToolUse(res, body, `toolu_${marker.toLowerCase()}`, commands[marker])
          return true
        },
      },
    })
    try {
      const observedStates = new Set<string>()
      const observe = async () => {
        const value = await real.snapshot()
        observedStates.add(`${value.state}:${value.blockedReason ?? '-'}`)
        return value
      }

      const allowed = await prompt(real.userDataDir, real.nodeId, 'RUN_ALLOWED: run the command.')
      expect(allowed.exitCode, JSON.stringify(allowed)).toBe(0)
      await expect
        .poll(
          async () => {
            await observe()
            return toolResults.RUN_ALLOWED !== undefined
          },
          { timeout: 60_000, intervals: [200, 500] },
        )
        .toBe(true)
      await expect.poll(async () => (await observe()).state, { timeout: 30_000 }).toBe('idle')
      expect([...observedStates].filter(entry => entry.startsWith('waiting'))).toEqual([])
      expect(toolResults.RUN_ALLOWED).not.toMatch(/permission|denied|not allowed/i)
      await testInfo.attach('allowed-tool-result', {
        body: Buffer.from(toolResults.RUN_ALLOWED),
        contentType: 'text/plain',
      })

      const control = await prompt(real.userDataDir, real.nodeId, 'RUN_CONTROL: run the command.')
      expect(control.exitCode, JSON.stringify(control)).toBe(0)
      await expect
        .poll(async () => (await observe()).blockedReason, { timeout: 60_000 })
        .toBe('permission')
      expect(toolResults.RUN_CONTROL).toBeUndefined()
    } finally {
      await real.close()
    }
  })
})
