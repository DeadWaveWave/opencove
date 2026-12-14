// Deterministic agent provider for request-level CLI specs. It reports turns through the generated
// hook commands exactly as a provider would, replies "Stub reply to: <prompt>", and accepts
// bracketed-paste prompts on stdin. It never needs a network or a real provider.
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

const [, cwd, , , , , ...args] = process.argv.slice(2)
const settingsPath = args.includes('--settings') ? args[args.indexOf('--settings') + 1] : null
const settings = settingsPath ? JSON.parse(readFileSync(settingsPath, 'utf8')) : { hooks: {} }
const sessionIndex = args.includes('--session-id')
  ? args.indexOf('--session-id')
  : args.indexOf('--resume')
const providerSessionId = sessionIndex >= 0 ? args[sessionIndex + 1] : 'request-session'
const dashes = args.indexOf('--')
const initialPrompt = dashes >= 0 && args[dashes + 1] ? args[dashes + 1] : null

const hook = (event, fields = {}) =>
  new Promise(resolve => {
    const handler = settings.hooks?.[event]?.[0]?.hooks?.[0]
    if (!handler) {
      resolve()
      return
    }
    const child = spawn(handler.command, handler.args ?? [], {
      env: process.env,
      stdio: ['pipe', 'ignore', 'ignore'],
      shell: !handler.args,
    })
    child.stdin.on('error', () => {})
    child.stdin.end(
      JSON.stringify({
        session_id: providerSessionId,
        transcript_path: join(cwd, '.request-agent.jsonl'),
        cwd,
        hook_event_name: event,
        tool_name: 'Bash',
        ...fields,
      }),
    )
    child.once('error', () => resolve())
    child.once('exit', () => resolve())
  })

let turn = 0
let pending = Promise.resolve()
const runTurn = text => {
  const number = ++turn
  const prompt = text.replace(/\r\n|\r/g, '\n').replace(/[ \t\n]+$/, '')
  pending = pending.then(async () => {
    process.stdout.write(`\r\n> ${prompt}\r\n`)
    await hook('UserPromptSubmit', { prompt, prompt_id: `request-prompt-${number}` })
    const reply = `Stub reply to: ${prompt}`
    process.stdout.write(`${reply}\r\n`)
    await hook('Stop', {
      prompt_id: `request-prompt-${number}`,
      last_assistant_message: reply,
      stop_hook_active: false,
    })
  })
}

process.stdin.setRawMode?.(true)
process.stdin.resume()
process.stdout.write('\u001b[?2004h\r\n[request stub] ready\r\n')
await hook('SessionStart', { source: 'startup' })
if (initialPrompt) {
  runTurn(initialPrompt)
}
const decoder = new StringDecoder('utf8')
let buffer = ''
let paste = false
let draft = ''
process.stdin.on('data', chunk => {
  buffer += decoder.write(chunk)
  while (buffer.length) {
    if (paste) {
      const end = buffer.indexOf('\u001b[201~')
      if (end < 0) {
        break
      }
      draft += buffer.slice(0, end)
      buffer = buffer.slice(end + 6)
      paste = false
    } else if (buffer.startsWith('\u001b[200~')) {
      buffer = buffer.slice(6)
      paste = true
    } else if ('\u001b[200~'.startsWith(buffer)) {
      break
    } else {
      const ch = buffer[0]
      buffer = buffer.slice(1)
      if (ch === '\u0003') {
        pending.then(() => process.exit(0))
        return
      }
      if (ch === '\r') {
        const text = draft
        draft = ''
        if (text.trim()) {
          runTurn(text)
        }
      } else {
        draft += ch
      }
    }
  }
})
setInterval(() => {}, 1000)
