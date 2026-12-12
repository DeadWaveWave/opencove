// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { CONTROL_SURFACE_OPERATIONS } from '../../../src/shared/contracts/controlSurface/operations'
import {
  sessionGrantAccess,
  sessionGrantDeniedError,
} from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'
import { operationClass } from '../../../src/app/main/controlSurface/http/operationClasses'
import { sessionGrantRule } from '../../../src/app/main/controlSurface/http/sessionGrantPolicy'
import { SESSION_GRANT_CONTROL_LEVEL_PATH } from '../../../src/app/main/controlSurface/http/sessionGrantLaunchPolicy'

const levels = [
  { level: 'collaborator', setting: 'collaborator', hostsAgent: true },
  { level: 'operator', setting: 'operator', hostsAgent: true },
] as const
const ids = CONTROL_SURFACE_OPERATIONS.map(op => op.id)
const grant = { tier: 'interact' } as const

function deniedMessage(id: string, control: (typeof levels)[number]): string {
  const error = sessionGrantDeniedError(id, grant, control)
  return String((error.details as { message?: unknown }).message)
}

describe.each(levels)('session-grant refusal text at the $level level', control => {
  const denied = ids.filter(id => sessionGrantAccess(id, grant, control).access === 'denied')

  it.each(denied)('%s says what did not change and never offers a wider credential', id => {
    const message = deniedMessage(id, control)
    expect(message).toMatch(/\. Nothing was changed\.$/)
    expect(message).not.toMatch(/\btoken\b|bearer|(wider|another|different|new) credential/i)
  })

  it.each(denied.filter(id => operationClass(id) === 'human'))(
    '%s (human) says only a person can do it and never suggests the Operator level',
    id => {
      const message = deniedMessage(id, control)
      expect(message).toContain('only a person can do this')
      expect(message).not.toMatch(/operator/i)
    },
  )
})

it.each(ids.filter(id => operationClass(id) === 'configure'))(
  '%s (configure) at collaborator names the Operator level and its GUI place to an agent',
  id => {
    const message = deniedMessage(id, levels[0])
    expect(message).toContain('needs the Operator agent control level')
    expect(message).toContain(SESSION_GRANT_CONTROL_LEVEL_PATH)
  },
)

/** One sentence per constrained operation: the rule a refusal of that operation states. */
const CONSTRAINT_SENTENCES: Record<string, string> = {
  'agent.prompt': 'agent terminals can send messages but cannot run provider commands',
  'agent.reload':
    'reload only agents your own creation tree started (any agent at the Operator level, or from a terminal the user opened); your own agent only with includingSelf',
  'node.delete':
    'closing a window ends its running session only when your own creation tree started it (any at the Operator level, or from a terminal the user opened); your own node only with includingSelf',
  'space.archive':
    'archiving ends running sessions only when your own creation tree started them (any at the Operator level, or from a terminal the user opened); a Space holding your own node only with includingSelf',
  'session.stopNode':
    'stop only sessions your own creation tree started (any session at the Operator level, or from a terminal the user opened)',
  'session.kill':
    'stop only sessions your own creation tree started (any session at the Operator level, or from a terminal the user opened)',
  'node.create':
    'agent and terminal creation requires a current local canvas session, depth at most 3 and at most 6 live descendants per tree',
  'note.append': 'append text only to notes in your project',
  'terminal.send':
    'types only into running plain terminals created by your own creation tree; send messages to agents with opencove agent prompt',
  'task.claim':
    'claim tasks only for your own agents or agents you started in the same project and Space',
  'task.release':
    'release tasks only when the holder is your own agent or an agent you started in your project',
  'plugin.setEnabled':
    'agents may disable a plugin; only a person enables one, because that starts its code',
  'plugin.install': 'a plugin an agent installs stays disabled until a person enables it',
  'plugin.git.install': 'a plugin an agent installs stays disabled until a person enables it',
  'plugin.git.update':
    'agents may change the code of a disabled plugin only; applying code to an enabled plugin is for a person',
  'plugin.git.apply':
    'agents may change the code of a disabled plugin only; applying code to an enabled plugin is for a person',
  'plugin.reload':
    'agents may change the code of a disabled plugin only; applying code to an enabled plugin is for a person',
  'plugin.rollback':
    'agents may change the code of a disabled plugin only; applying code to an enabled plugin is for a person',
  'pty.spawn':
    'runtime creation requires admitted local node.create; use opencove node create agent or opencove node create terminal',
  'pty.spawnInMount':
    'runtime creation requires admitted local node.create; use opencove node create agent or opencove node create terminal',
  'session.launchAgent':
    'runtime creation requires admitted local node.create; agent terminals inherit saved settings unless agentFullAccess explicitly chooses permissions for that agent; prompts must describe a task and cannot run provider commands',
  'session.launchAgentInMount':
    'runtime creation requires admitted local node.create; agent terminals inherit saved settings unless agentFullAccess explicitly chooses permissions for that agent; prompts must describe a task and cannot run provider commands',
  'session.spawnTerminal':
    'runtime creation requires admitted local node.create; use opencove node create agent or opencove node create terminal',
}

it('pins one rule sentence for every constrained operation', () => {
  const constrained = Object.fromEntries(
    ids.flatMap(id => {
      const rule = sessionGrantRule(id, 'operator')
      return rule.access === 'constrained' ? [[id, rule.reason]] : []
    }),
  )
  expect(constrained).toEqual(CONSTRAINT_SENTENCES)
  for (const sentence of Object.values(constrained)) {
    expect(sentence.trim()).not.toBe('')
  }
})
