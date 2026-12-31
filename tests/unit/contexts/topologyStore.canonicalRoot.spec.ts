// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CANONICAL_ROOT_CHECK_INTERVAL_MS } from '../../../src/app/main/controlSurface/topology/mountCanonicalRoot'
import { createWorkerTopologyStore } from '../../../src/app/main/controlSurface/topology/topologyStore'

const ROOT = '/home/me/project'
const REAL_ROOT = '/data/me/project'
const tempPaths: string[] = []

async function createSubject(
  readCanonicalRoot: () => Promise<string | null>,
  options: { userDataPath?: string; writeFileImpl?: typeof writeFile } = {},
) {
  const userDataPath =
    options.userDataPath ?? (await mkdtemp(join(tmpdir(), 'opencove-canonical-root-')))
  tempPaths.push(userDataPath)
  const read = vi.fn(readCanonicalRoot)
  const store = createWorkerTopologyStore({
    userDataPath,
    readCanonicalRoot: read,
    writeFileImpl: options.writeFileImpl,
  })
  const createMount = async (rootPath = ROOT) =>
    (await store.createMount({ projectId: 'p', endpointId: 'local', rootPath, name: null })).mount
  const saved = async () =>
    JSON.parse(await readFile(join(userDataPath, 'worker-topology.json'), 'utf8')).mounts
  return { userDataPath, store, read, createMount, saved }
}

// #995: the topology store remembers the real path of a mount root next to the root itself.
describe('the remembered real path of a mount root', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['performance'] })
  })
  afterEach(async () => {
    vi.useRealTimers()
    await Promise.all(
      tempPaths.splice(0).map(async path => await rm(path, { recursive: true, force: true })),
    )
  })

  it('is saved, listed and resolved with the mount, and survives a restart', async () => {
    const first = await createSubject(async () => REAL_ROOT)
    const mount = await first.createMount()
    expect(mount).not.toHaveProperty('canonicalRootPath')

    expect(await first.store.checkMountCanonicalRoot(mount)).toBe(REAL_ROOT)

    const second = await createSubject(async () => null, { userDataPath: first.userDataPath })
    for (const { store } of [first, second]) {
      // eslint-disable-next-line no-await-in-loop
      expect((await store.listMounts({ projectId: 'p' })).mounts).toMatchObject([
        { rootPath: ROOT, canonicalRootPath: REAL_ROOT },
      ])
      // eslint-disable-next-line no-await-in-loop
      expect(await store.resolveMountTarget({ mountId: mount.mountId })).toMatchObject({
        rootPath: ROOT,
        rootUri: `file://${ROOT}`,
        canonicalRootPath: REAL_ROOT,
      })
    }
  })

  it('asks once for concurrent requests, and again only after the interval', async () => {
    let answer = REAL_ROOT
    const { store, read, createMount } = await createSubject(async () => answer)
    const mount = await createMount()

    await Promise.all([1, 2, 3].map(async () => await store.checkMountCanonicalRoot(mount)))
    expect(read).toHaveBeenCalledTimes(1)

    // The link is pointed at another folder.
    answer = '/data/new/project'
    vi.advanceTimersByTime(CANONICAL_ROOT_CHECK_INTERVAL_MS - 1)
    expect(await store.checkMountCanonicalRoot(mount)).toBe(REAL_ROOT)
    vi.advanceTimersByTime(1)
    expect(await store.checkMountCanonicalRoot(mount)).toBe('/data/new/project')
    expect(read).toHaveBeenCalledTimes(2)
    expect((await store.listMounts({ projectId: 'p' })).mounts[0]?.canonicalRootPath).toBe(
      '/data/new/project',
    )
  })

  it('keeps the last known path when nobody answers, and asks again next time', async () => {
    let online = true
    const { store, read, createMount } = await createSubject(async () => {
      if (!online) {
        throw new Error('offline')
      }
      return REAL_ROOT
    })
    const mount = await createMount()
    await store.checkMountCanonicalRoot(mount)
    online = false
    vi.advanceTimersByTime(CANONICAL_ROOT_CHECK_INTERVAL_MS)

    expect(await store.checkMountCanonicalRoot(mount)).toBe(REAL_ROOT)
    expect(await store.checkMountCanonicalRoot(mount)).toBe(REAL_ROOT)
    expect(read).toHaveBeenCalledTimes(3)
  })

  it.each([
    ['the root itself', ROOT],
    ['the filesystem root', '/'],
    ['a relative path', 'data/project'],
    ['nothing', null],
  ])('forgets the path when the Worker answers %s', async (_name, next) => {
    let answer: string | null = REAL_ROOT
    const { store, createMount, saved } = await createSubject(async () => answer)
    const mount = await createMount()
    await store.checkMountCanonicalRoot(mount)
    expect((await saved())[0]).toHaveProperty('canonicalRootPath', REAL_ROOT)

    answer = next
    vi.advanceTimersByTime(CANONICAL_ROOT_CHECK_INTERVAL_MS)
    expect(await store.checkMountCanonicalRoot(mount)).toBeNull()
    expect((await saved())[0]).not.toHaveProperty('canonicalRootPath')
  })

  it('does not read a filesystem root out of an edited file', async () => {
    const { userDataPath, store, createMount } = await createSubject(async () => REAL_ROOT)
    await store.checkMountCanonicalRoot(await createMount())
    const file = join(userDataPath, 'worker-topology.json')
    await writeFile(file, (await readFile(file, 'utf8')).replace(REAL_ROOT, '/'))

    const reopened = await createSubject(async () => null, { userDataPath })
    expect((await reopened.store.listMounts({ projectId: 'p' })).mounts[0]).not.toHaveProperty(
      'canonicalRootPath',
    )
  })

  it('writes nothing when the answer did not change', async () => {
    let writes = 0
    const writeFileImpl: typeof writeFile = async (...args) => {
      writes += 1
      await writeFile(...args)
    }
    const { store, createMount } = await createSubject(async () => REAL_ROOT, { writeFileImpl })
    const mount = await createMount()
    await store.checkMountCanonicalRoot(mount)
    const before = writes
    vi.advanceTimersByTime(CANONICAL_ROOT_CHECK_INTERVAL_MS)
    await store.checkMountCanonicalRoot(mount)
    expect(writes).toBe(before)
  })

  it('gives a removed mount nothing, also when it is removed during the check', async () => {
    let answer!: (path: string) => void
    const { store, read, createMount, saved } = await createSubject(
      async () =>
        await new Promise<string>(resolve => {
          answer = resolve
        }),
    )
    const mount = await createMount()
    const pending = store.checkMountCanonicalRoot(mount)
    await vi.waitFor(() => expect(read).toHaveBeenCalled())
    await store.removeMount({ mountId: mount.mountId })
    answer(REAL_ROOT)

    expect(await pending).toBeNull()
    expect(await saved()).toEqual([])
    expect(await store.checkMountCanonicalRoot(mount)).toBeNull()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('does not report a failed save as a change of the person’s, and still answers', async () => {
    let failing = false
    const writeFileImpl: typeof writeFile = async (...args) => {
      if (failing) {
        throw new Error('disk full')
      }
      await writeFile(...args)
    }
    const { store, createMount } = await createSubject(async () => REAL_ROOT, { writeFileImpl })
    const mount = await createMount()
    failing = true

    expect(await store.checkMountCanonicalRoot(mount)).toBe(REAL_ROOT)
    expect(await store.getPersistenceIssue?.()).toBeNull()
  })
})
