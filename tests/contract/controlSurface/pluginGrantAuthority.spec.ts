// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { sessionGrantAccess } from '../../../src/app/main/controlSurface/http/sessionGrantAuthorization'
import { pluginCodeAuthority } from '../../../src/app/main/controlSurface/http/sessionGrantPluginPolicy'
import { createControlSurface } from '../../../src/app/main/controlSurface/controlSurface'
import { createControlSurfaceHttpServerContext } from '../../../src/app/main/controlSurface/controlSurfaceHttpServerContext'
import { SessionGrantRegistry } from '../../../src/app/main/controlSurface/http/sessionGrantRegistry'
import { registerPluginHandlers } from '../../../src/app/main/controlSurface/handlers/pluginHandlers'
import { registerPluginDistributionHandlers } from '../../../src/app/main/controlSurface/handlers/pluginDistributionHandlers'
import type { RequestAuth } from '../../../src/app/main/controlSurface/http/requestAuth'
import { PluginInstallationManager } from '../../../src/contexts/plugins/application/PluginInstallationManager'
import { PluginDistributionService } from '../../../src/contexts/plugins/application/PluginDistributionService'
import { LocalPluginFiles } from '../../../src/contexts/plugins/infrastructure/LocalPluginFiles'
import { GitPluginSources } from '../../../src/contexts/plugins/infrastructure/GitPluginSources'
import { git } from '../../../src/contexts/plugins/infrastructure/pluginGitCommands'

const operator = { level: 'operator', setting: 'operator' } as const
const collaborator = { level: 'collaborator', setting: 'collaborator' } as const

describe('pluginCodeAuthority', () => {
  const grant = new SessionGrantRegistry(() => true).issue({
    projectId: 'p',
    spaceId: 's',
    nodeId: 'n',
    sessionId: 'session',
  }).grant

  it.each([
    ['a person', { kind: 'bearer' }, true],
    ['an operator grant', { kind: 'session-grant', grant, control: operator }, true],
    ['a collaborator grant', { kind: 'session-grant', grant, control: collaborator }, false],
    ['a grant without control', { kind: 'session-grant', grant }, false],
  ] as const)('%s: mayStartCode=%s', (_name, auth, expected) => {
    expect(pluginCodeAuthority(auth as RequestAuth)).toEqual({ mayStartCode: expected })
  })
})

describe('plugin decisions by control level', () => {
  // [operation, collaborator, operator]
  it.each([
    ['plugin.list', 'allowed', 'allowed'],
    ['plugin.details', 'allowed', 'allowed'],
    ['plugin.source', 'allowed', 'allowed'],
    ['plugin.skill.get', 'allowed', 'allowed'],
    ['plugin.preferences.get', 'allowed', 'allowed'],
    ['plugin.window.list', 'allowed', 'allowed'],
    ['plugin.discover', 'denied', 'allowed'],
    ['plugin.git.check', 'denied', 'allowed'],
    ['plugin.repository.details', 'denied', 'allowed'],
    ['plugin.uninstall', 'denied', 'allowed'],
    ['plugin.command.run', 'denied', 'allowed'],
    ['plugin.window.open', 'denied', 'allowed'],
    ['plugin.preferences.set', 'denied', 'allowed'],
    ['plugin.install', 'denied', 'allowed'],
    ['plugin.git.install', 'denied', 'allowed'],
    ['plugin.setEnabled', 'denied', 'allowed'],
    ['plugin.git.update', 'denied', 'allowed'],
    ['plugin.git.apply', 'denied', 'allowed'],
    ['plugin.reload', 'denied', 'allowed'],
    ['plugin.rollback', 'denied', 'allowed'],
    ['plugin.host.request', 'denied', 'denied'],
    ['plugin.invoke', 'denied', 'denied'],
    // Only an OpenCove window mounts a plugin view; a preview view starts the plugin's backend.
    ['plugin.view.open', 'denied', 'denied'],
    ['plugin.sidebar.items', 'denied', 'denied'],
  ] as const)('%s: collaborator %s, operator %s', (id, atCollaborator, atOperator) => {
    expect(sessionGrantAccess(id, { tier: 'interact' }, collaborator).access).toBe(atCollaborator)
    expect(sessionGrantAccess(id, { tier: 'interact' }, operator).access).toBe(atOperator)
  })
})

const pkg = {
  apiVersion: 1,
  id: 'authority-fixture',
  version: '1.0.0',
  displayName: 'Authority fixture',
  description: 'Neutral fixture',
  main: 'main.mjs',
  view: { entry: 'index.html' },
}
let root: string
let repository: string
let local: string
let started: string[]
const managers: PluginInstallationManager[] = []

async function commit(directory: string, message = 'change') {
  await git(directory, ['add', '--all'])
  await git(directory, [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    message,
  ])
}

function harness() {
  const profile = join(root, 'profile')
  const files = new LocalPluginFiles(profile, process.platform, null)
  const manager = new PluginInstallationManager({
    files,
    backend: {
      start: async snapshot => {
        started.push(await readFile(join(snapshot.directory, 'main.mjs'), 'utf8'))
        return { invoke: async () => null, dispose: async () => undefined }
      },
    },
    createId: randomUUID,
    reservedIds: [],
    scheduleViewExpiry: () => () => undefined,
  })
  managers.push(manager)
  const service = new PluginDistributionService(manager, files, new GitPluginSources(profile))
  const surface = createControlSurface()
  registerPluginHandlers(surface, manager, service)
  registerPluginDistributionHandlers(surface, service)
  const base = createControlSurfaceHttpServerContext({
    enableWebShell: false,
    ptyProtocolVersion: 1,
    replayWindowMaxBytes: 10,
  })
  const { grant } = new SessionGrantRegistry(() => true).issue({
    projectId: 'p',
    spaceId: 's',
    nodeId: 'n',
    sessionId: 'session',
  })
  const auth: Record<'bearer' | 'collaborator' | 'operator', RequestAuth> = {
    bearer: { kind: 'bearer' },
    collaborator: { kind: 'session-grant', grant, control: collaborator },
    operator: { kind: 'session-grant', grant, control: operator },
  }
  const call = async (caller: keyof typeof auth, id: string, payload: unknown) => {
    const result = await surface.invoke(
      { ...base, requestAuth: auth[caller] },
      { id, kind: 'command', payload },
    )
    return result as { ok: boolean; value?: Record<string, unknown>; error?: unknown }
  }
  const enabled = async () => (await manager.list()).find(p => p.id === pkg.id)?.enabled
  return { call, manager, service, enabled }
}

const harnessGrant = () =>
  new SessionGrantRegistry(() => true).issue({
    projectId: 'p',
    spaceId: 's',
    nodeId: 'n',
    sessionId: 'session',
  }).grant
const operatorRefusal = {
  ok: false,
  error: { code: 'common.forbidden', details: { requires: 'operator_level' } },
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opencove-plugin-authority-'))
  started = []
  repository = join(root, 'remote')
  local = join(root, 'local')
  for (const directory of [repository, local]) {
    await mkdir(directory)
    await writeFile(join(directory, 'opencove.plugin.json'), JSON.stringify(pkg))
    await writeFile(join(directory, 'main.mjs'), 'version-one')
    await writeFile(join(directory, 'index.html'), '<html><head></head><body>one</body></html>')
  }
  await git(repository, ['init', '-b', 'main'])
  await commit(repository, 'initial')
})
afterEach(async () => {
  await Promise.all(managers.splice(0).map(manager => manager.dispose()))
  await rm(root, { recursive: true, force: true })
})

describe('who may start plugin code', { timeout: 30_000 }, () => {
  it.each([
    ['bearer', 'plugin.install', true],
    ['operator', 'plugin.install', true],
    ['bearer', 'plugin.git.install', true],
    ['operator', 'plugin.git.install', true],
  ] as const)('%s %s: lands enabled=%s', async (caller, id, expectEnabled) => {
    const { call, enabled } = harness()
    const payload = id === 'plugin.install' ? { directory: local } : { repository, ref: 'main' }
    const result = await call(caller, id, payload)
    expect(result.ok).toBe(true)
    expect(await enabled()).toBe(expectEnabled)
    expect(started).toEqual(expectEnabled ? ['version-one'] : [])
  })

  it('refuses a Git build step for a grant without operator control before cloning, with the commands to do it by hand', async () => {
    const { service, enabled } = harness()
    const build = { kind: 'npm', script: 'build', outputDirectory: 'dist' } as const
    await expect(
      service.install(
        { repository, ref: 'main', directory: 'plugins/clock', build },
        pluginCodeAuthority({
          kind: 'session-grant',
          grant: harnessGrant(),
          control: collaborator,
        }),
      ),
    ).rejects.toMatchObject({ name: 'PluginBuildRefusedError' })
    expect(await enabled()).toBeUndefined()
    // Refused before anything was cloned.
    await expect(readFile(join(root, 'profile', 'plugins', 'git'))).rejects.toMatchObject({
      code: 'ENOENT',
    })
  })

  it('lets an operator and a person reach the Git build step', async () => {
    const { call } = harness()
    const build = { kind: 'npm', script: 'build', outputDirectory: 'dist' }
    for (const caller of ['operator', 'bearer'] as const) {
      // Here the build stops at the missing lockfile.
      expect(
        await call(caller, 'plugin.git.install', { repository, ref: 'main', build }),
      ).toMatchObject({
        ok: true,
        value: {
          status: 'failed',
          error: 'A frozen dependency lockfile is required for source builds.',
        },
      })
    }
  })

  it.each(['plugin.install', 'plugin.git.install'] as const)(
    'refuses %s at the collaborator level',
    async id => {
      const { call, enabled } = harness()
      const payload = id === 'plugin.install' ? { directory: local } : { repository }
      expect(await call('collaborator', id, payload)).toMatchObject(operatorRefusal)
      expect(await enabled()).toBeUndefined()
    },
  )

  it.each([
    // [caller, initially enabled, requested, outcome]
    ['bearer', false, true, 'ok'],
    ['bearer', true, false, 'ok'],
    ['operator', false, true, 'ok'],
    ['operator', true, true, 'ok'],
    ['operator', true, false, 'ok'],
    ['operator', false, false, 'ok'],
    ['collaborator', true, false, 'operator_level'],
    ['collaborator', false, true, 'operator_level'],
  ] as const)(
    'plugin.setEnabled as %s (enabled=%s -> %s): %s',
    async (caller, initially, requested, outcome) => {
      const { call, manager, enabled } = harness()
      await manager.install(local)
      if (!initially) {
        await manager.setEnabled(pkg.id, false)
      }
      started = []
      const result = await call(caller, 'plugin.setEnabled', {
        pluginId: pkg.id,
        enabled: requested,
      })
      if (outcome === 'ok') {
        expect(result.ok).toBe(true)
        expect(await enabled()).toBe(requested)
        expect(started).toEqual(requested && !initially ? ['version-one'] : [])
      } else {
        expect(result).toMatchObject(operatorRefusal)
        expect(await enabled()).toBe(initially)
        expect(started).toEqual([])
      }
    },
  )

  it.each([
    ['bearer', true, 'ok'],
    ['operator', true, 'ok'],
    ['operator', false, 'ok'],
    ['collaborator', false, 'operator_level'],
  ] as const)('local plugin.reload as %s (enabled=%s): %s', async (caller, initially, outcome) => {
    const { call, manager, enabled } = harness()
    await manager.install(local, { mayStartCode: initially })
    await writeFile(join(local, 'main.mjs'), 'version-two')
    started = []
    const result = await call(caller, 'plugin.reload', { pluginId: pkg.id })
    if (outcome === 'ok') {
      expect(result.ok).toBe(true)
      expect(started).toEqual(initially ? ['version-two'] : [])
    } else {
      expect(result).toMatchObject(operatorRefusal)
      expect(started).toEqual([])
    }
    expect(await enabled()).toBe(initially)
  })

  it.each([
    ['bearer', true, 'ok'],
    ['operator', true, 'ok'],
    ['operator', false, 'ok'],
    ['collaborator', false, 'operator_level'],
  ] as const)(
    'Git update, reload and rollback as %s (enabled=%s): %s',
    async (caller, initially, outcome) => {
      const { call, service, manager, enabled } = harness()
      const installed = await service.install(
        { repository, ref: 'main' },
        { mayStartCode: initially },
      )
      await writeFile(join(repository, 'main.mjs'), 'version-two')
      await commit(repository)
      started = []
      const update = await call(caller, 'plugin.git.update', { pluginId: pkg.id })
      const reload = await call(caller, 'plugin.reload', { pluginId: pkg.id })
      const rollback = await call(caller, 'plugin.rollback', {
        pluginId: pkg.id,
        revision: installed.plugin!.revision,
      })
      if (outcome === 'ok') {
        expect(update).toMatchObject({ ok: true, value: { status: 'updated' } })
        expect(reload.ok).toBe(true)
        expect(rollback.ok).toBe(true)
        expect((await manager.list())[0].revision).toBe(installed.plugin!.revision)
        expect(started.length > 0).toBe(initially)
      } else {
        const refusal = operatorRefusal
        expect(update).toMatchObject(refusal)
        expect(reload).toMatchObject(refusal)
        expect(rollback).toMatchObject(refusal)
        expect((await manager.list())[0].revision).toBe(installed.plugin!.revision)
        expect(started).toEqual([])
      }
      expect(await enabled()).toBe(initially)
    },
  )

  it.each(['operator', 'collaborator'] as const)(
    'never starts a preview backend for a %s grant, even for a plugin it installed',
    async caller => {
      const { call, manager, enabled } = harness()
      await writeFile(
        join(local, 'opencove.plugin.json'),
        JSON.stringify({ ...pkg, preview: 'index.html' }),
      )
      await manager.install(local, { mayStartCode: false })
      expect(await enabled()).toBe(false)
      const view = { pluginId: pkg.id, nodeId: 'n', preview: true }
      expect(await call(caller, 'plugin.view.open', view)).toMatchObject({
        ok: false,
        error: { code: 'common.forbidden', details: { reason: 'operation_denied' } },
      })
      // The installation transaction refuses it as well, whatever admitted the call.
      await expect(manager.openView(view, { mayStartCode: false })).rejects.toMatchObject({
        name: 'PluginCodeStartRefusedError',
        pluginId: pkg.id,
      })
      expect(started).toEqual([])
      // A person's preview does start it: that is the decision the rule waits for.
      expect((await call('bearer', 'plugin.view.open', view)).ok).toBe(true)
      expect(started).toEqual(['version-one'])
    },
  )

  it('applies a prepared candidate to an enabled plugin as an operator', async () => {
    const { call, service, manager, enabled } = harness()
    await service.install({ repository })
    const source = (await service.inspect(pkg.id)).sourceDirectory
    await writeFile(join(source, 'index.html'), '<html>personal</html>')
    await writeFile(join(repository, 'index.html'), '<html>remote</html>')
    await commit(repository)
    const conflict = await service.update(pkg.id)
    expect(conflict.status).toBe('conflict')
    await writeFile(join(conflict.candidateDirectory, 'index.html'), '<html>resolved</html>')
    await commit(conflict.candidateDirectory, 'resolve')
    const before = (await manager.list())[0].revision
    started = []

    expect(
      await call('collaborator', 'plugin.git.apply', { candidateId: conflict.candidateId }),
    ).toMatchObject(operatorRefusal)
    expect((await manager.list())[0].revision).toBe(before)
    expect(
      await call('operator', 'plugin.git.apply', { candidateId: conflict.candidateId }),
    ).toMatchObject({ ok: true })
    expect((await manager.list())[0].revision).not.toBe(before)
    expect(await enabled()).toBe(true)
  })

  it('refuses a grant without operator control inside the installation transaction', async () => {
    const { manager, enabled } = harness()
    await manager.install(local)
    const authority = pluginCodeAuthority({
      kind: 'session-grant',
      grant: harnessGrant(),
      control: collaborator,
    })
    await manager.setEnabled(pkg.id, false)
    await expect(manager.setEnabled(pkg.id, true, authority)).rejects.toMatchObject({
      name: 'PluginCodeStartRefusedError',
    })
    expect(await enabled()).toBe(false)
  })

  it('lets an operator disable and uninstall a running plugin', async () => {
    const { call, manager } = harness()
    await manager.install(local)
    expect(
      await call('operator', 'plugin.setEnabled', { pluginId: pkg.id, enabled: false }),
    ).toMatchObject({ ok: true, value: { enabled: false, status: 'disabled' } })
    expect(await call('operator', 'plugin.uninstall', { pluginId: pkg.id })).toMatchObject({
      ok: true,
    })
    expect(await manager.list()).toEqual([])
  })
})
