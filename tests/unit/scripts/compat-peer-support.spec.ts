import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createGitRepository,
  removeTemporaryRepositories,
  repositoryRoot,
  runScript,
  writeRepositoryFile,
} from './repoFixture'

const REGISTRY = 'src/shared/compat/compatRegistry.json'

afterEach(removeTemporaryRepositories)

function check(version: string, peerSupport: unknown, ...args: string[]) {
  const root = createGitRepository()
  writeRepositoryFile(root, 'package.json', JSON.stringify({ name: 'fixture', version }))
  writeRepositoryFile(
    root,
    REGISTRY,
    JSON.stringify({
      upgradeSupport: { floor: '0.0.1', reviewBy: '9.0.0', decidedIn: '#1' },
      peerSupport,
      entries: {},
    }),
  )
  writeRepositoryFile(root, 'src/feature.ts', 'export const value = 1\n')
  return runScript('check-compat-expiry.mjs', root, args)
}

const oldest = (version: string) => ({ oldest: version, decidedIn: '#970' })

describe('compat check: the oldest supported peer (rule g)', () => {
  it.each([
    ['0.7.0', '0.5.0'],
    // The paths for older peers are deleted before the version in package.json changes.
    ['0.7.0', '0.6.0'],
    ['0.8.0', '0.6.0'],
    ['0.8.3', '0.7.0'],
    ['0.10.0', '0.8.0'],
  ])('after %s it may be %s', (version, peer) => {
    expect(check(version, oldest(peer))).toMatchObject({ status: 0 })
  })

  it.each([
    ['further back than the policy', '0.8.0', '0.5.0', 'it must be 0.6.0, or 0.7.0'],
    ['newer than the policy', '0.7.0', '0.7.0', 'it must be 0.5.0, or 0.6.0'],
  ])('fails when it is %s', (_name, version, peer, message) => {
    const result = check(version, oldest(peer))
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('[peer-support]')
    expect(result.stderr).toContain(message)
  })

  it('must be exact for the release that is prepared', () => {
    expect(check('0.7.0', oldest('0.6.0'), '--at', '0.8.0').status).toBe(0)
    expect(check('0.7.0', oldest('0.5.0'), '--at', '0.8.0').stderr).toContain(
      'release 0.8.0 works with 0.6.0 and later: set 0.6.0',
    )
    expect(check('0.7.0', oldest('0.6.0'), '--at', '0.7.1').stderr).toContain(
      'release 0.7.1 works with 0.5.0 and later: set 0.5.0',
    )
  })

  it('asks for a decision when the major version has too few minor versions', () => {
    expect(check('1.0.0', oldest('0.12.0')).stderr).toContain('decide which peers it works with')
  })

  it.each([
    ['nothing', undefined],
    ['no number', { oldest: 'v0.6', decidedIn: '#970' }],
    ['no decision', { oldest: '0.6.0' }],
  ])('fails when the registry says %s', (_name, peerSupport) => {
    const result = check('0.8.0', peerSupport)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('The registry needs `peerSupport`')
  })

  it('is stated once in the source of this repository', () => {
    const registry = JSON.parse(readFileSync(resolve(repositoryRoot, REGISTRY), 'utf8')) as {
      peerSupport: { oldest: string }
    }
    const { oldest: number } = registry.peerSupport
    const found = execFileSync('git', ['grep', '-lE', `['"\`]${number}['"\`]`, '--', 'src'], {
      cwd: repositoryRoot,
      encoding: 'utf8',
    })
    expect(found.trim().split('\n')).toEqual([REGISTRY])
  })
})
