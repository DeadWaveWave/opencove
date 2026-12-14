// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { run } from '../../../src/app/cli/core/run'
import { renderNextIn, shellFlavour } from '../../../src/app/cli/core/shellFlavour'
import { identityFixture, node } from './cliIdentity.helpers'

describe('shellFlavour', () => {
  it.each([
    [{ OPENCOVE_SHELL: 'powershell' }, 'linux', 'powershell'],
    [{ OPENCOVE_SHELL: 'PowerShell ' }, 'darwin', 'powershell'],
    [{ OPENCOVE_SHELL: 'posix' }, 'win32', 'posix'],
    [{ OPENCOVE_SHELL: 'posix', SHELL: '/usr/bin/bash' }, 'win32', 'posix'],
    [{}, 'win32', 'powershell'],
    [{ OPENCOVE_SHELL: 'cmd' }, 'win32', 'powershell'],
    [{ SHELL: '/usr/bin/bash' }, 'win32', 'posix'],
    [{ MSYSTEM: 'MINGW64' }, 'win32', 'posix'],
    [{}, 'linux', 'posix'],
    [{}, 'darwin', 'posix'],
  ] as const)('%j on %s is %s', (env, platform, flavour) => {
    expect(shellFlavour(env, platform)).toBe(flavour)
  })
})

describe('renderNextIn', () => {
  const result = {
    changed: 1,
    next: ["opencove node get --node 'it'\\''s $(id)'"],
    results: [
      { target: 'a', ok: true, title: "it's" },
      {
        target: 'b',
        ok: false,
        error: { code: 'x', next: ['opencove node list --space "@self"', 'not a command'] },
      },
    ],
  }

  it('renders every next, at any depth, for PowerShell and leaves the rest alone', () => {
    const rendered = renderNextIn(result, 'powershell')
    expect(rendered.next).toEqual(["opencove node get --node 'it''s $(id)'"])
    expect(rendered.results[1].error?.next).toEqual([
      "opencove node list --space '@self'",
      'not a command',
    ])
    expect(rendered.results[0]).toBe(result.results[0])
    expect(result.next[0]).toBe("opencove node get --node 'it'\\''s $(id)'")
  })

  it('returns POSIX output unchanged', () => {
    expect(renderNextIn(result, 'posix')).toBe(result)
  })
})

describe('a refusal printed through run()', () => {
  async function refusal(argv: string[], shell: 'posix' | 'powershell') {
    const f = identityFixture()
    f.io.env.OPENCOVE_SHELL = shell
    f.values['node.list'] = { nodes: [{ ...node, title: "it's $(id)" }] }
    f.values['node.get'] = { node: { ...node, title: "it's $(id)" } }
    // The Worker's self-protection refusal, with a canonical command of its own in details.next.
    const original = f.io.fetch
    f.io.fetch = async (url, init) =>
      JSON.parse(String(init?.body)).id === 'node.delete'
        ? new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: 'common.invalid_input',
                debugMessage: 'The selection contains your own node. Nothing was changed.',
                details: {
                  reason: 'including_self_required',
                  next: [`opencove node list --title "Today's plan"`],
                },
              },
            }),
          )
        : original(url, init)
    const code = await run(argv, f.io)
    return { code, next: f.error().next as string[] }
  }

  it('prints the canonical command for POSIX shells', async () => {
    const unknown = await refusal(['node', 'update', '--node', 'Shell', '--titel', "it's"], 'posix')
    expect(unknown.code).toBe(2)
    expect(unknown.next).toEqual(['opencove node update --node Shell --title "it\'s"'])
    const self = await refusal(['node', 'delete', '--node', "it's $(id)"], 'posix')
    expect(self.next).toEqual([
      `opencove node delete --node 'it'\\''s $(id)' --including-self`,
      `opencove node list --title "Today's plan"`,
    ])
  })

  it('prints the PowerShell form for PowerShell', async () => {
    const unknown = await refusal(
      ['node', 'update', '--node', 'Shell', '--titel', "it's $(id)"],
      'powershell',
    )
    expect(unknown.next).toEqual([`opencove node update --node Shell --title 'it''s $(id)'`])
    const self = await refusal(['node', 'delete', '--node', "it's $(id)"], 'powershell')
    expect(self.next).toEqual([
      `opencove node delete --node 'it''s $(id)' --including-self`,
      `opencove node list --title "Today's plan"`,
    ])
    expect(self.next.join('\n')).not.toContain("\\'")
  })
})
