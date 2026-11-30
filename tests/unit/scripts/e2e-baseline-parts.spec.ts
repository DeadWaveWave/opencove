// @vitest-environment node
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readBaselineParts, writeBaselineParts } from '../../../scripts/lib/e2e-report.mjs'

const PARTS = 4
const partOf = (id: string) => createHash('sha256').update(id).digest()[0] % PARTS

// Ids that share one partition, in sorted order, so a test can add two of them far apart.
function idsInOnePartition(count: number): string[] {
  const ids: string[] = []
  for (let index = 0; ids.length < count; index++) {
    const id = `tests/e2e/sample.spec.ts › case ${String(index).padStart(4, '0')}`
    if (partOf(id) === 0) {
      ids.push(id)
    }
  }
  return ids
}

const directories: string[] = []
const scratch = () => {
  const directory = mkdtempSync(join(tmpdir(), 'e2e-baseline-parts-'))
  directories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

const entriesOf = (ids: string[]) => Object.fromEntries(ids.map(id => [id, 'Desktop: reason']))

describe('E2E baseline partitions', () => {
  it('stores each partition as its entries only, with no derived total', async () => {
    const directory = scratch()
    await writeBaselineParts(directory, 'cases', entriesOf(idsInOnePartition(3)))

    for (let part = 0; part < PARTS; part++) {
      const data = JSON.parse(readFileSync(join(directory, `cases-${part}.json`), 'utf8'))
      expect(Object.keys(data).sort()).toEqual(['entries', 'version'])
    }
    expect(Object.keys(readBaselineParts(directory, 'cases'))).toHaveLength(3)
  })

  // Two pull requests that each add a case to the same partition merge without a textual
  // conflict. A stored total would merge to one side's value and break the file; with entries
  // only, the merged file holds both additions and reads.
  it('reads the merge of two parallel additions to one partition', async () => {
    const [first, ...rest] = idsInOnePartition(8)
    const middle = rest.slice(0, 5)
    const last = rest[5]!
    const base = scratch()
    const left = scratch()
    const right = scratch()
    await writeBaselineParts(base, 'cases', entriesOf(middle))
    await writeBaselineParts(left, 'cases', entriesOf([first!, ...middle]))
    await writeBaselineParts(right, 'cases', entriesOf([...middle, last]))

    const file = 'cases-0.json'
    execFileSync('git', ['merge-file', join(left, file), join(base, file), join(right, file)])
    writeFileSync(join(right, file), readFileSync(join(left, file)))
    for (let part = 1; part < PARTS; part++) {
      writeFileSync(
        join(right, `cases-${part}.json`),
        readFileSync(join(base, `cases-${part}.json`)),
      )
    }

    expect(Object.keys(readBaselineParts(right, 'cases')).sort()).toEqual(
      [first!, ...middle, last].sort(),
    )
  })

  it('rejects a partition that still stores a total', async () => {
    const directory = scratch()
    await writeBaselineParts(directory, 'cases', entriesOf(idsInOnePartition(2)))
    const path = join(directory, 'cases-0.json')
    const data = JSON.parse(readFileSync(path, 'utf8'))
    writeFileSync(path, JSON.stringify({ version: 1, count: 2, entries: data.entries }))

    expect(() => readBaselineParts(directory, 'cases')).toThrow(/Invalid baseline: cases-0\.json/)
  })
})
