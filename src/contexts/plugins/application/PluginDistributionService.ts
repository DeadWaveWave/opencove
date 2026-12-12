import type { PluginInstallationManager } from './PluginInstallationManager'
import type {
  PluginFilesPort,
  PluginInstallationRecord,
  PluginSnapshot,
} from './PluginRuntimePorts'
import type { PluginDistributionPort } from './PluginDistributionPort'
import type {
  PluginDistributionResult,
  PluginGitCandidate,
  PluginGitInstallInput,
  PluginGitSource,
} from '../domain/pluginDistributionTypes'
import {
  assertMayBuildPluginSource,
  assertMayPublishPluginCode,
  PluginAlreadyInstalledError,
  PERSON_PLUGIN_CODE_AUTHORITY,
  PluginCodeStartRefusedError,
  type PluginCodeAuthority,
} from '../domain/pluginCodeAuthority'

const PERSON = PERSON_PLUGIN_CODE_AUTHORITY

/** What a managed Git source would build, in the shape of an install request. */
function distributionRequest(source: PluginGitSource, ref?: string) {
  return {
    repository: source.repository,
    ref: ref ?? source.ref,
    directory: source.packageDirectory,
    build: source.build,
  }
}

/** Candidate IO is isolated; only the installation manager may publish a generation. */
export class PluginDistributionService {
  private operations: Promise<unknown> = Promise.resolve()
  constructor(
    private readonly manager: PluginInstallationManager,
    private readonly files: PluginFilesPort,
    private readonly source: PluginDistributionPort,
  ) {}
  /** One Git operation at a time; whatever it returns, only checkouts still in use remain. */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operations.then(async () => {
      try {
        return await operation()
      } finally {
        await this.retainReferencedSources()
      }
    })
    this.operations = result.catch(() => undefined)
    return result
  }
  private async retainReferencedSources(): Promise<void> {
    let records: PluginInstallationRecord[]
    try {
      records = await this.files.readRegistry()
    } catch {
      return // An unreadable registry cannot prove any checkout is unused.
    }
    await this.source.retain(
      records
        .flatMap(record => [record, ...(record.history ?? [])])
        .flatMap(item => [
          item.sourceDirectory,
          ...(item.distribution ? [item.distribution.directory] : []),
        ]),
    )
  }
  private async expected(pluginId: string) {
    const { record, manifest, runtimeEpoch } = await this.manager.installationState(pluginId)
    return {
      record,
      expected: {
        revision: record.revision,
        runtimeGeneration: manifest.runtimeGeneration!,
        runtimeEpoch,
        sourceDirectory: record.sourceDirectory,
      },
    }
  }
  async install(
    input: PluginGitInstallInput,
    authority: PluginCodeAuthority = PERSON,
  ): Promise<PluginDistributionResult> {
    // Refused before anything is cloned: nothing to clean up, nothing installed.
    assertMayBuildPluginSource(input, authority)
    return this.serialize(async () => this.publish(await this.source.clone(input), authority))
  }
  async update(
    pluginId: string,
    ref?: string,
    authority: PluginCodeAuthority = PERSON,
  ): Promise<PluginDistributionResult> {
    return this.serialize(async () => {
      const { record, expected } = await this.expected(pluginId)
      if (!record.distribution) {
        throw new Error('This installation has no managed Git source.')
      }
      assertMayPublishPluginCode(pluginId, record.enabled, authority)
      assertMayBuildPluginSource(distributionRequest(record.distribution, ref), authority)
      const candidate = await this.source.merge(record.distribution, ref)
      candidate.pluginId = pluginId
      candidate.expected = expected
      await this.source.save(candidate)
      if (candidate.status === 'conflict') {
        return this.result(candidate, 'conflict')
      }
      return this.publish(candidate, authority)
    })
  }
  async rebuild(
    pluginId: string,
    authority: PluginCodeAuthority = PERSON,
  ): Promise<PluginDistributionResult | import('../domain/pluginTypes').PluginManifest> {
    return this.serialize(async () => {
      const { record, expected } = await this.expected(pluginId)
      if (!record.distribution) {
        return this.manager.reload(pluginId, authority)
      }
      assertMayPublishPluginCode(pluginId, record.enabled, authority)
      assertMayBuildPluginSource(distributionRequest(record.distribution), authority)
      const candidate = await this.source.rebuild(record.distribution)
      candidate.pluginId = pluginId
      candidate.expected = expected
      await this.source.save(candidate)
      return this.publish(candidate, authority)
    })
  }
  async apply(
    candidateId: string,
    authority: PluginCodeAuthority = PERSON,
  ): Promise<PluginDistributionResult> {
    return this.serialize(async () => {
      const candidate = await this.source.candidate(candidateId)
      if (candidate.pluginId && !authority.mayStartCode) {
        const { record } = await this.manager.installationState(candidate.pluginId)
        assertMayPublishPluginCode(candidate.pluginId, record.enabled, authority)
      }
      return this.publish(candidate, authority)
    })
  }
  private result(
    candidate: PluginGitCandidate,
    status: PluginDistributionResult['status'],
  ): PluginDistributionResult {
    return {
      status,
      candidateId: candidate.id,
      candidateDirectory: candidate.directory,
      ...(candidate.error ? { error: candidate.error } : {}),
    }
  }
  private async publish(
    candidate: PluginGitCandidate,
    authority: PluginCodeAuthority,
  ): Promise<PluginDistributionResult> {
    if (candidate.status === 'published') {
      throw new Error('Candidate already published; prepare a new update.')
    }
    // `apply` of a prepared candidate reaches here without the checks above.
    assertMayBuildPluginSource(distributionRequest(candidate.source), authority)
    let snapshot: PluginSnapshot | null = null
    try {
      if (candidate.expected && candidate.pluginId) {
        const current = await this.expected(candidate.pluginId)
        if (JSON.stringify(current.expected) !== JSON.stringify(candidate.expected)) {
          throw new Error(
            'Candidate is stale after installation change or Worker restart; prepare a fresh update.',
          )
        }
      }
      const directory = await this.source.build(candidate)
      snapshot = await this.files.snapshot(directory)
      if (candidate.pluginId && snapshot.package.id !== candidate.pluginId) {
        throw new Error('A Git update cannot change plugin id.')
      }
      candidate.pluginId = snapshot.package.id
      if (
        candidate.baseSource &&
        (await this.source.fingerprint(candidate.baseSource.directory)) !==
          candidate.baseSource.fingerprint
      ) {
        throw new Error(
          'Editable source changed while preparing this candidate; prepare a fresh update. Personal files are untouched.',
        )
      }
      const plugin = await this.manager.publishPrepared(
        { ...snapshot, sourceDirectory: candidate.directory, distribution: candidate.source },
        candidate.expected,
        async () => {
          if (
            candidate.baseSource &&
            (await this.source.fingerprint(candidate.baseSource.directory)) !==
              candidate.baseSource.fingerprint
          ) {
            throw new Error(
              'Editable source changed during activation; candidate was not published.',
            )
          }
        },
        authority,
      )
      candidate.status = 'published'
      delete candidate.error
      // The active registry is authoritative; diagnostics cannot undo a successful publication.
      await this.source.save(candidate).catch(() => undefined)
      return { ...this.result(candidate, candidate.expected ? 'updated' : 'installed'), plugin }
    } catch (error) {
      // All or nothing: a publication that did not happen leaves no artifact behind.
      if (snapshot) {
        await this.files.discard(snapshot)
      }
      if (error instanceof PluginCodeStartRefusedError) {
        // An authority refusal is not a build failure: the candidate stays ready for a person.
        throw error
      }
      if (error instanceof PluginAlreadyInstalledError) {
        // Refused like a directory install: a fresh clone that can never publish is removed too.
        if (!candidate.expected) {
          await this.source.discard(candidate)
        }
        throw error
      }
      candidate.status = 'failed'
      candidate.error = error instanceof Error ? error.message : String(error)
      await this.source.save(candidate)
      return this.result(candidate, 'failed')
    }
  }
  async check(pluginId: string, ref?: string) {
    const { record } = await this.manager.installationState(pluginId)
    if (!record.distribution) {
      throw new Error('This installation has no managed Git source.')
    }
    return this.source.check(record.distribution, ref)
  }
  async inspect(pluginId: string) {
    const { record, expected } = await this.expected(pluginId)
    const fingerprint = record.distribution
      ? await this.source.fingerprint(record.sourceDirectory)
      : null
    const observation = record.distribution
      ? await this.source.inspect(record.distribution)
      : { dirty: false, headCommit: null }
    return {
      pluginId,
      sourceDirectory: record.sourceDirectory,
      distribution: record.distribution ?? null,
      ...observation,
      history: (record.history ?? []).map(item => ({
        revision: item.revision,
        version: item.package.version,
        sourceDirectory: item.sourceDirectory,
        upstreamCommit: item.distribution?.upstreamCommit,
      })),
      candidates: (await this.source.candidates(pluginId))
        .filter(item => item.status !== 'published')
        .map(item => ({
          id: item.id,
          directory: item.directory,
          status: item.status,
          error: item.error,
          stale:
            item.expected && JSON.stringify(item.expected) !== JSON.stringify(expected)
              ? ('installation' as const)
              : item.baseSource && item.baseSource.fingerprint !== fingerprint
                ? ('source' as const)
                : null,
        })),
    }
  }
  async rollback(pluginId: string, revision: string, authority: PluginCodeAuthority = PERSON) {
    return this.serialize(async () => {
      const { record, expected } = await this.expected(pluginId)
      assertMayPublishPluginCode(pluginId, record.enabled, authority)
      const version = record.history?.find(item => item.revision === revision)
      if (!version) {
        throw new Error('Revision is not in this installation’s retained code history.')
      }
      const snapshot = await this.files.restore({ ...version, enabled: record.enabled })
      return this.manager.publishPrepared(snapshot, expected, undefined, authority)
    })
  }
  repositoryDetails(repository: string) {
    return this.source.repositoryDetails(repository)
  }
  discover(query: string) {
    return this.source.discover(query)
  }
}
