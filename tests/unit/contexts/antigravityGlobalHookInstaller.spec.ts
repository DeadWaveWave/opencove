// @vitest-environment node
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  ANTIGRAVITY_HOOK_NAME,
  AntigravityGlobalHookInstaller,
} from '../../../src/contexts/agent/infrastructure/providers/antigravity/AntigravityGlobalHookInstaller'
import { antigravitySessionStartHookScript } from '../../../src/contexts/agent/infrastructure/providers/antigravity/AntigravitySessionStartHook'

const roots: string[] = []
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function fixture(platform: NodeJS.Platform = 'linux') {
  const root = await mkdtemp(join(tmpdir(), 'opencove-agy-global-hook-'))
  roots.push(root)
  const hooksPath = join(root, 'home', '.gemini', 'config', 'hooks.json')
  const installer = new AntigravityGlobalHookInstaller({
    hooksPath,
    scriptDirectory: join(root, 'user-data', 'runtime', 'antigravity-hook'),
    runtimeExecutable: "/Applications/Open Cove's.app/opencove",
    platform,
  })
  const read = async () => JSON.parse(await readFile(hooksPath, 'utf8')) as Record<string, unknown>
  return { root, hooksPath, installer, read }
}

describe('agy global SessionStart hook entry', () => {
  it('creates the hooks file with one named entry and the app-owned script', async () => {
    const { hooksPath, installer, read } = await fixture()

    await expect(installer.ensure()).resolves.toBe('installed')

    expect(await read()).toEqual({
      [ANTIGRAVITY_HOOK_NAME]: {
        SessionStart: [{ type: 'command', command: installer.hookCommand(), timeout: 5 }],
      },
    })
    expect((await stat(hooksPath)).mode & 0o777).toBe(0o600)
    expect(await readFile(installer.scriptPath(), 'utf8')).toBe(antigravitySessionStartHookScript)
    expect(installer.hookCommand()).toBe(
      `[ -n "\${OPENCOVE_ANTIGRAVITY_HOOK_TOKEN:-}" ] || { cat >/dev/null; printf '{}\\n'; exit 0; }; ` +
        `exec env ELECTRON_RUN_AS_NODE=1 '/Applications/Open Cove'"'"'s.app/opencove' ` +
        `'${installer.scriptPath()}'`,
    )
  })

  it("keeps the user's hooks and file mode, and only adds or updates its own entry", async () => {
    const { hooksPath, installer, read } = await fixture()
    const mine = { PostToolUse: [{ matcher: 'run_command', hooks: [{ command: './lint.sh' }] }] }
    await mkdir(join(hooksPath, '..'), { recursive: true })
    await writeFile(
      hooksPath,
      JSON.stringify({ lint: mine, [ANTIGRAVITY_HOOK_NAME]: { SessionStart: [] } }),
      { mode: 0o644 },
    )

    await expect(installer.ensure()).resolves.toBe('installed')

    const hooks = await read()
    expect(hooks.lint).toEqual(mine)
    expect(hooks[ANTIGRAVITY_HOOK_NAME]).toMatchObject({
      SessionStart: [{ command: installer.hookCommand() }],
    })
    expect((await stat(hooksPath)).mode & 0o777).toBe(0o644)
  })

  it('does not rewrite a current entry', async () => {
    const { hooksPath, installer } = await fixture()
    await installer.ensure()
    const before = await stat(hooksPath)

    await expect(installer.ensure()).resolves.toBe('installed')

    expect((await stat(hooksPath)).mtimeMs).toBe(before.mtimeMs)
  })

  it('leaves an entry the user disabled alone', async () => {
    const { hooksPath, installer } = await fixture()
    await mkdir(join(hooksPath, '..'), { recursive: true })
    const disabled = JSON.stringify({ [ANTIGRAVITY_HOOK_NAME]: { enabled: false } })
    await writeFile(hooksPath, disabled)

    await expect(installer.ensure()).resolves.toBe('declined')

    expect(await readFile(hooksPath, 'utf8')).toBe(disabled)
  })

  it.each([
    ['not JSON', '{ "lint": '],
    ['JSON with comments', '// mine\n{}'],
    ['an array', '[]'],
  ])('never touches a hooks file that is %s', async (_case, contents) => {
    const { hooksPath, installer } = await fixture()
    await mkdir(join(hooksPath, '..'), { recursive: true })
    await writeFile(hooksPath, contents)

    await expect(installer.ensure()).resolves.toBe('error')

    expect(await readFile(hooksPath, 'utf8')).toBe(contents)
    expect(await readdir(join(hooksPath, '..'))).toEqual(['hooks.json'])
  })

  it('updates a symlinked hooks file where it points', async () => {
    const { root, hooksPath, installer } = await fixture()
    const target = join(root, 'dotfiles', 'hooks.json')
    await mkdir(join(target, '..'), { recursive: true })
    await writeFile(target, '{}')
    await mkdir(join(hooksPath, '..'), { recursive: true })
    await symlink(target, hooksPath)

    await expect(installer.ensure()).resolves.toBe('installed')

    expect((await stat(hooksPath)).isFile()).toBe(true)
    expect(JSON.parse(await readFile(target, 'utf8'))).toHaveProperty(ANTIGRAVITY_HOOK_NAME)
  })

  it('serializes concurrent launches into one consistent file', async () => {
    const { installer, read } = await fixture()

    await expect(Promise.all([installer.ensure(), installer.ensure()])).resolves.toEqual([
      'installed',
      'installed',
    ])

    expect(Object.keys(await read())).toEqual([ANTIGRAVITY_HOOK_NAME])
  })

  it('writes nothing on native Windows, where the hook shell is not verified', async () => {
    const { hooksPath, installer } = await fixture('win32')

    await expect(installer.ensure()).resolves.toBe('unsupported')

    await expect(stat(hooksPath)).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
