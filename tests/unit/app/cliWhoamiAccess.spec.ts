// @vitest-environment node
import { expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { ACCESS_LEVEL_RULES } from '../../../src/app/cli/core/identity'
import { identityFixture, who } from './cliIdentity.helpers'

function fixture(value: Record<string, unknown>, tty = false) {
  const f = identityFixture(value.kind === 'session-grant')
  f.io.stdout.isTTY = tty
  f.values['system.whoami'] = value
  return f
}

it.each(['collaborator', 'operator'] as const)(
  'whoami says what the %s level allows and names the guide',
  async level => {
    const f = fixture({ ...who, controlLevel: level, controlLevelSetting: level })
    expect(await run(['whoami'], f.io)).toBe(0)
    const result = JSON.parse(f.out())
    expect(result).toMatchObject({ controlLevel: level, nodeId: who.nodeId })
    expect(result.access).toEqual({
      level,
      allows: ACCESS_LEVEL_RULES[level],
      guide: 'opencove skill access',
    })
  },
)

it('a person’s terminal says it has no grant in the same place', async () => {
  const f = fixture({ kind: 'bearer', scopeTier: 'admin' })
  expect(await run(['whoami'], f.io)).toBe(0)
  expect(JSON.parse(f.out()).access).toEqual({
    level: null,
    allows: ACCESS_LEVEL_RULES.person,
    guide: 'opencove skill access',
  })
})

it('a grant whose level the Worker does not report adds nothing', async () => {
  const f = fixture({ ...who })
  expect(await run(['whoami'], f.io)).toBe(0)
  expect(JSON.parse(f.out())).not.toHaveProperty('access')
})

it('the interactive text form adds one access line', async () => {
  const f = fixture({ ...who, controlLevel: 'collaborator' }, true)
  expect(await run(['whoami'], f.io)).toBe(0)
  const lines = f.out().trimEnd().split('\n')
  expect(lines.at(-1)).toBe(
    `Access: collaborator. ${ACCESS_LEVEL_RULES.collaborator} (opencove skill access)`,
  )
})

it('the errors topic lists the same level sentences', async () => {
  const f = fixture({ ...who })
  expect(await run(['help', 'errors'], f.io)).toBe(0)
  const flat = f.out().replace(/\s+/gu, ' ')
  expect(flat).toContain(ACCESS_LEVEL_RULES.collaborator)
  expect(flat).toContain(ACCESS_LEVEL_RULES.operator)
})
