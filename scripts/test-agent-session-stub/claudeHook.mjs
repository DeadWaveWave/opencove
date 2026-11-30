const SIGNALS = {
  '<test-hook-initial-working>': {
    version: 1,
    state: 'working',
    hookEventName: 'UserPromptSubmit',
  },
  '<test-hook-tool>': {
    version: 1,
    state: 'working',
    hookEventName: 'PreToolUse',
    tool: { name: 'Bash', useId: 'tool-ordinary', input: { command: 'true' } },
  },
  '<test-hook-waiting>': {
    version: 1,
    state: 'waiting',
    hookEventName: 'PermissionRequest',
    tool: { name: 'Bash', useId: 'tool-waiting', input: { command: 'pnpm test' } },
  },
  '<test-hook-done>': {
    version: 1,
    state: 'done',
    hookEventName: 'Stop',
  },
  '<test-hook-compact-start>': {
    version: 1,
    state: 'working',
    hookEventName: 'PreCompact',
  },
  '<test-hook-compact-end>': {
    version: 1,
    state: 'done',
    hookEventName: 'PostCompact',
  },
}

import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { appendClaudeRecord, resolveScenarioSessionFile } from '../test-agent-session-jsonl.mjs'

async function postHook(envelope) {
  const endpoint = process.env.OPENCOVE_CLAUDE_HOOK_ENDPOINT
  const token = process.env.OPENCOVE_CLAUDE_HOOK_TOKEN
  if (!endpoint || !token) {
    throw new Error('Claude hook stub did not receive its correlation environment.')
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-opencove-hook-token': token,
    },
    body: JSON.stringify(envelope),
  })
  if (!response.ok) {
    throw new Error(`Claude hook stub POST failed with ${response.status}.`)
  }
}

async function runClaudeHookScenario(
  cwd,
  { sessionFileWarmStandby, mode = 'new', resumeSessionId = null },
) {
  const sessionFilePath = sessionFileWarmStandby
    ? (await resolveScenarioSessionFile({ provider: 'claude-code', cwd, mode, resumeSessionId }))
        .sessionFilePath
    : null
  const claudeSessionId =
    resumeSessionId?.trim() ||
    (sessionFilePath ? basename(sessionFilePath, '.jsonl') : randomUUID())
  if (sessionFilePath) {
    await appendClaudeRecord(sessionFilePath, {
      type: 'user',
      message: { content: [{ type: 'text', text: 'Begin arbitration test.' }] },
    })
  }
  process.stdout.write('[opencove-test-hook] ready\n')

  await new Promise((resolveRun, reject) => {
    let input = ''
    let operation = Promise.resolve()
    const cleanup = () => {
      process.stdin.off('data', onData)
      process.stdin.pause()
    }
    const onData = chunk => {
      for (const byte of Buffer.from(chunk)) {
        if (byte === 0x03) {
          cleanup()
          void operation.then(resolveRun, reject)
          return
        }
        input += String.fromCharCode(byte)
        if (sessionFilePath && input.endsWith('<test-session-standby>')) {
          input = ''
          operation = operation.then(async () => {
            await appendClaudeRecord(sessionFilePath, {
              type: 'assistant',
              message: {
                content: [{ type: 'text', text: 'Conflicting fallback standby.' }],
                stop_reason: 'end_turn',
              },
            })
            process.stdout.write('[opencove-test-hook] session-standby\n')
          })
          continue
        }
        const matched = Object.entries(SIGNALS).find(([signal]) => input.endsWith(signal))
        if (matched) {
          input = ''
          operation = operation.then(async () => {
            await postHook({ ...matched[1], claudeSessionId })
            process.stdout.write(`[opencove-test-hook] ${matched[1].state}\n`)
          })
        } else if (input.length > 64) {
          input = input.slice(-64)
        }
      }
    }
    process.stdin.on('data', onData)
    process.stdin.resume()
  })
}

export async function runClaudeHookLifecycleScenario(cwd, identity = {}) {
  await runClaudeHookScenario(cwd, { ...identity, sessionFileWarmStandby: false })
}

export async function runClaudeHookArbitrationScenario(cwd, identity = {}) {
  await runClaudeHookScenario(cwd, { ...identity, sessionFileWarmStandby: true })
}

export async function runClaudeHookFallbackScenario(
  cwd,
  { mode = 'new', resumeSessionId = null } = {},
) {
  const { sessionFilePath } = await resolveScenarioSessionFile({
    provider: 'claude-code',
    cwd,
    mode,
    resumeSessionId,
  })
  await appendClaudeRecord(sessionFilePath, {
    type: 'assistant',
    message: {
      content: [{ type: 'text', text: 'Fallback ready.' }],
      stop_reason: 'end_turn',
    },
  })
  process.stdout.write('[opencove-test-hook-fallback] ready\n')
  await new Promise(resolveRun => {
    process.stdin.on('data', chunk => {
      if (Buffer.from(chunk).includes(0x03)) {
        resolveRun()
      }
    })
    process.stdin.resume()
  })
}
