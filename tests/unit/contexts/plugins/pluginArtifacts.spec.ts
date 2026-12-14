// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PluginInstallationManager } from '../../../../src/contexts/plugins/application/PluginInstallationManager'
import { PluginDistributionService } from '../../../../src/contexts/plugins/application/PluginDistributionService'
import { LocalPluginFiles } from '../../../../src/contexts/plugins/infrastructure/LocalPluginFiles'
import { GitPluginSources } from '../../../../src/contexts/plugins/infrastructure/GitPluginSources'
import { git } from '../../../../src/contexts/plugins/infrastructure/pluginGitCommands'

let root: string, source: string, profile: string
const managers: PluginInstallationManager[] = []
const pkg = {
  apiVersion: 1,
  id: 'artifact-fixture',
  version: '1.0.0',
  displayName: 'Artifact fixture',
  description: 'Fixture',
  view: { entry: 'index.html' },
}

function runtime() {
  const files = new LocalPluginFiles(profile)
  const manager = new PluginInstallationManager({
    files,
    backend: { start: async () => ({ invoke: async () => null, dispose: async () => undefined }) },
    createId: randomUUID,
    reservedIds: [],
    scheduleViewExpiry: () => () => undefined,
  })
  managers.push(manager)
  const sources = new GitPluginSources(profile)
  return { manager, files, service: new PluginDistributionService(manager, files, sources) }
}
const entries = (directory: string) => readdir(directory).catch(() => [] as string[])
const artifacts = () => entries(join(profile, 'plugins', 'artifacts'))

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opencove-plugin-artifacts-'))
  source = join(root, 'source')
  profile = join(root, 'profile')
  await mkdir(source)
  await writeFile(join(source, 'opencove.plugin.json'), JSON.stringify(pkg))
  await writeFile(join(source, 'index.html'), '<html><body>one</body></html>')
})
afterEach(async () => {
  await Promise.all(managers.splice(0).map(manager => manager.dispose()))
  await rm(root, { recursive: true, force: true })
})

describe('plugin artifacts: an install that publishes nothing leaves nothing behind', () => {
  it('three identical installs and a refused one keep exactly the published artifact', async () => {
    const { manager, files } = runtime()
    const first = await manager.install(source)
    expect(first.changed).toBe(true)
    const published = await artifacts()
    expect(published).toHaveLength(1)

    for (let attempt = 0; attempt < 2; attempt++) {
      expect(await manager.install(source)).toMatchObject({ changed: false })
    }
    await writeFile(join(source, 'index.html'), '<html><body>two</body></html>')
    await expect(manager.install(source)).rejects.toMatchObject({
      name: 'PluginAlreadyInstalledError',
      pluginId: pkg.id,
      enabled: true,
    })
    expect(await artifacts()).toEqual(published)
    expect((await files.readRegistry()).map(record => record.revision)).toEqual(published)
  })

  it('a refused Git install over an installed id answers like a directory install and removes its clone and artifact', async () => {
    const repository = join(root, 'remote')
    await mkdir(repository)
    await writeFile(join(repository, 'opencove.plugin.json'), JSON.stringify(pkg))
    await writeFile(join(repository, 'index.html'), '<html><body>git</body></html>')
    await git(repository, ['init', '-b', 'main'])
    await git(repository, ['add', '--all'])
    await git(repository, [
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      'commit',
      '-m',
      'initial',
    ])
    const { manager, service } = runtime()
    await manager.install(source)
    const published = await artifacts()
    const sources = await entries(join(profile, 'plugins', 'git', 'sources'))

    await expect(service.install({ repository })).rejects.toMatchObject({
      name: 'PluginAlreadyInstalledError',
      pluginId: pkg.id,
      enabled: true,
    })
    expect(await artifacts()).toEqual(published)
    expect(await entries(join(profile, 'plugins', 'git', 'sources'))).toEqual(sources)
    expect(await entries(join(profile, 'plugins', 'git', 'candidates'))).toEqual([])
  })

  it('startup removes artifacts no installation or code history references', async () => {
    const first = runtime()
    await first.manager.install(source)
    await writeFile(join(source, 'index.html'), '<html><body>two</body></html>')
    await first.manager.reload(pkg.id)
    const kept = (await artifacts()).toSorted()
    expect(kept).toHaveLength(2) // the active code and its rollback history
    const orphan = join(profile, 'plugins', 'artifacts', 'a'.repeat(64))
    await mkdir(orphan)
    await writeFile(join(orphan, 'opencove.plugin.json'), '{}')
    const foreign = join(profile, 'plugins', 'artifacts', 'not-an-artifact')
    await mkdir(foreign)
    await first.manager.dispose()

    const restarted = runtime()
    expect(await restarted.manager.list()).toMatchObject([{ id: pkg.id }])
    expect((await artifacts()).toSorted()).toEqual([...kept, 'not-an-artifact'].toSorted())
  })

  it('a publication removes artifacts that fell out of the code history, without a restart', async () => {
    const { manager, files } = runtime()
    await manager.install(source)
    for (let index = 0; index < 21; index++) {
      await writeFile(join(source, 'index.html'), `<html><body>${index}</body></html>`)
      await manager.reload(pkg.id)
    }
    const [record] = await files.readRegistry()
    expect(record.history).toHaveLength(20)
    expect(await artifacts()).toEqual(
      [record.revision, ...record.history!.map(item => item.revision)].toSorted(),
    )
  })
})
