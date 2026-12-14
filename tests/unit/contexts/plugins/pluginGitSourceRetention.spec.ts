// @vitest-environment node
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PluginInstallationManager } from '../../../../src/contexts/plugins/application/PluginInstallationManager'
import { PluginDistributionService } from '../../../../src/contexts/plugins/application/PluginDistributionService'
import { LocalPluginFiles } from '../../../../src/contexts/plugins/infrastructure/LocalPluginFiles'
import { GitPluginSources } from '../../../../src/contexts/plugins/infrastructure/GitPluginSources'
import { git } from '../../../../src/contexts/plugins/infrastructure/pluginGitCommands'

let root: string, repository: string, profile: string
const managers: PluginInstallationManager[] = []
const pkg = {
  apiVersion: 1,
  id: 'retention-fixture',
  version: '1.0.0',
  displayName: 'Retention fixture',
  description: 'Fixture',
  view: { entry: 'index.html' },
}

async function commit(directory: string) {
  await git(directory, ['add', '--all'])
  await git(directory, [
    '-c',
    'user.name=Fixture',
    '-c',
    'user.email=fixture@example.invalid',
    'commit',
    '-m',
    'change',
  ])
}
function runtime() {
  const files = new LocalPluginFiles(profile)
  const sources = new GitPluginSources(profile)
  const manager = new PluginInstallationManager({
    files,
    backend: { start: async () => ({ invoke: async () => null, dispose: async () => undefined }) },
    createId: randomUUID,
    reservedIds: [],
    scheduleViewExpiry: () => () => undefined,
  })
  managers.push(manager)
  return {
    manager,
    files,
    sources,
    service: new PluginDistributionService(manager, files, sources),
  }
}
const entries = async (directory: string) =>
  (await readdir(directory).catch(() => [] as string[])).toSorted()
const sourceDirectories = () => entries(join(profile, 'plugins', 'git', 'sources'))
const candidateRecords = () => entries(join(profile, 'plugins', 'git', 'candidates'))
const artifacts = () => entries(join(profile, 'plugins', 'artifacts'))

/** Every source directory is one that an installed record (or its history) or a stored candidate names. */
async function expectOnlyReferencedSources(files: LocalPluginFiles) {
  const referenced = new Set<string>()
  for (const record of await files.readRegistry()) {
    for (const item of [record, ...(record.history ?? [])]) {
      referenced.add(basename(item.sourceDirectory))
    }
  }
  for (const name of await candidateRecords()) {
    const candidate = JSON.parse(
      await readFile(join(profile, 'plugins', 'git', 'candidates', name), 'utf8'),
    ) as { directory: string }
    referenced.add(basename(candidate.directory))
  }
  expect(await sourceDirectories()).toEqual([...referenced].toSorted())
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'opencove-plugin-retention-'))
  repository = join(root, 'remote')
  profile = join(root, 'profile')
  await mkdir(repository)
  await git(repository, ['init', '-b', 'main'])
  await writeFile(join(repository, 'opencove.plugin.json'), JSON.stringify(pkg))
  await writeFile(join(repository, 'index.html'), '<html><body>one</body></html>')
  await commit(repository)
})
afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(managers.splice(0).map(manager => manager.dispose()))
  await rm(root, { recursive: true, force: true })
})

describe('a Git plugin source never outlives its use', { timeout: 60_000 }, () => {
  it('a clone whose ref does not exist leaves no directory', async () => {
    const { sources, service, files, manager } = runtime()
    expect(await sourceDirectories()).toEqual([])
    await expect(sources.clone({ repository, ref: 'no-such-ref' })).rejects.toThrow(
      'Git ref does not exist on the remote.',
    )
    expect(await sourceDirectories()).toEqual([])
    await expect(service.install({ repository, ref: 'no-such-ref' })).rejects.toThrow(
      'does not exist',
    )
    expect(await sourceDirectories()).toEqual([])
    expect(await candidateRecords()).toEqual([])

    const installed = await service.install({ repository })
    const before = await sourceDirectories()
    expect(before).toEqual([installed.candidateId])
    const { record } = await manager.installationState(pkg.id)
    await expect(sources.merge(record.distribution!, 'no-such-ref')).rejects.toThrow(
      'does not exist',
    )
    await expect(service.update(pkg.id, 'no-such-ref')).rejects.toThrow('does not exist')
    expect(await sourceDirectories()).toEqual(before)
    await expectOnlyReferencedSources(files)
  })

  it('a failed fresh install keeps only its newest failed candidate', async () => {
    await rm(join(repository, 'opencove.plugin.json'))
    await commit(repository)
    const { service, files } = runtime()
    const first = await service.install({ repository })
    expect(first).toMatchObject({ status: 'failed' })
    expect(await sourceDirectories()).toEqual([first.candidateId])
    const second = await service.install({ repository })
    expect(second).toMatchObject({ status: 'failed' })
    expect(await sourceDirectories()).toEqual([second.candidateId])
    expect(await candidateRecords()).toEqual([`${second.candidateId}.json`])
    await expectOnlyReferencedSources(files)
  })

  it('a failed update keeps only its newest failed candidate besides the installed source', async () => {
    const { service, files } = runtime()
    const installed = await service.install({ repository })
    await writeFile(join(repository, 'opencove.plugin.json'), '{bad')
    await commit(repository)
    const first = await service.update(pkg.id)
    expect(first).toMatchObject({ status: 'failed' })
    expect(await sourceDirectories()).toEqual([installed.candidateId, first.candidateId].toSorted())
    const second = await service.update(pkg.id)
    expect(second).toMatchObject({ status: 'failed' })
    expect(await sourceDirectories()).toEqual(
      [installed.candidateId, second.candidateId].toSorted(),
    )
    expect((await service.inspect(pkg.id)).candidates).toEqual([
      expect.objectContaining({ id: second.candidateId, status: 'failed' }),
    ])
    await expectOnlyReferencedSources(files)
  })

  it('a source directory left by an earlier version is removed by the next Git operation', async () => {
    const { service, files } = runtime()
    const orphan = join(profile, 'plugins', 'git', 'sources', randomUUID())
    await mkdir(orphan, { recursive: true })
    await writeFile(join(orphan, 'leftover'), 'x')
    const installed = await service.install({ repository })
    expect(await sourceDirectories()).toEqual([installed.candidateId])
    await expectOnlyReferencedSources(files)
  })

  it('a source that changes while preparing keeps the candidate it names, as a stored record', async () => {
    const { service, sources, files } = runtime()
    await service.install({ repository })
    const inspect = sources.inspect.bind(sources)
    vi.spyOn(sources, 'inspect')
      .mockImplementationOnce(inspect)
      .mockImplementationOnce(async source => ({
        ...(await inspect(source)),
        headCommit: 'f'.repeat(40),
      }))
    const refusal = await service.rebuild(pkg.id).catch((error: Error) => error)
    expect(refusal).toBeInstanceOf(Error)
    const retained = /candidate retained at (.+)\.$/.exec((refusal as Error).message)?.[1]
    expect(retained).toBeTruthy()
    expect(await sourceDirectories()).toContain(basename(retained!))
    await expectOnlyReferencedSources(files)
  })

  it('a candidate a refusal called retained survives the next failures of the same plugin', async () => {
    const { service, sources, files } = runtime()
    await service.install({ repository })
    const inspect = sources.inspect.bind(sources)
    const headChanges = () =>
      vi
        .spyOn(sources, 'inspect')
        .mockImplementationOnce(inspect)
        .mockImplementationOnce(async source => ({
          ...(await inspect(source)),
          headCommit: 'f'.repeat(40),
        }))
    headChanges()
    const first = (await service.rebuild(pkg.id).catch((error: Error) => error)) as Error
    const firstDirectory = /candidate retained at (.+)\.$/.exec(first.message)![1]
    headChanges()
    const second = (await service.rebuild(pkg.id).catch((error: Error) => error)) as Error
    const secondDirectory = /candidate retained at (.+)\.$/.exec(second.message)![1]
    expect(secondDirectory).not.toBe(firstDirectory)
    // An ordinary failed update afterwards prunes only ordinary failures.
    vi.restoreAllMocks()
    await writeFile(join(repository, 'opencove.plugin.json'), '{bad')
    await commit(repository)
    expect(await service.update(pkg.id)).toMatchObject({ status: 'failed' })
    const directories = await sourceDirectories()
    expect(directories).toContain(basename(firstDirectory))
    expect(directories).toContain(basename(secondDirectory))
    await expectOnlyReferencedSources(files)
  })

  it('successful rebuilds keep the sources their code history needs and delete the rest, artifacts too', async () => {
    const { service, files, manager } = runtime()
    const installed = await service.install({ repository })
    for (let index = 0; index < 21; index++) {
      expect(await service.rebuild(pkg.id)).toMatchObject({ status: 'updated' })
    }
    // The active source plus the 20 sources its code history can roll back to.
    const kept = await sourceDirectories()
    expect(kept).toHaveLength(21)
    expect(kept).not.toContain(installed.candidateId)
    await expectOnlyReferencedSources(files)
    const records = await files.readRegistry()
    const revisions = records.flatMap(record => [
      record.revision,
      ...(record.history ?? []).map(item => item.revision),
    ])
    expect(await artifacts()).toEqual(revisions.toSorted())
    expect(await artifacts()).not.toContain(installed.plugin!.revision)

    // The oldest rollback target still has its artifact and its source.
    const oldest = records[0].history!.at(-1)!
    expect((await service.rollback(pkg.id, oldest.revision)).revision).toBe(oldest.revision)
    expect((await service.inspect(pkg.id)).sourceDirectory).toBe(oldest.sourceDirectory)
    expect(await service.rebuild(pkg.id)).toMatchObject({ status: 'updated' })
    expect((await manager.list())[0].status).toBe('ready')
    await expectOnlyReferencedSources(files)
  })
})
