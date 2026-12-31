import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  countVirtualDisplays,
  resolveE2EWorkers,
  resolveWorkerCliContractWorkers,
} from '../../../scripts/lib/e2e-workers.mjs'

const rootDir = resolve(import.meta.dirname, '../../..')

describe('resolveE2EWorkers', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['0', 1],
    ['-2', 1],
    ['x', 1],
    ['1.5', 1],
    ['1', 1],
    [' 2 ', 2],
    ['3', 3],
  ])('maps OPENCOVE_E2E_WORKERS=%j to %i', (rawValue, expected) => {
    expect(resolveE2EWorkers(rawValue)).toBe(expected)
  })

  it('is the worker count of the Electron config, which defaults to one', async () => {
    const source = await readFile(resolve(rootDir, 'playwright.config.ts'), 'utf8')
    expect(source).toContain('resolveE2EWorkers(process.env.OPENCOVE_E2E_WORKERS)')
    expect(source).toContain('workers: e2eWorkers')
  })
})

describe('countVirtualDisplays', () => {
  const linux = { platform: 'linux', workers: 1, env: {} }

  it('starts one display on a Linux host without any, such as a cloud container', () => {
    expect(countVirtualDisplays(linux)).toBe(1)
    expect(countVirtualDisplays({ ...linux, env: { DISPLAY: ' ', WAYLAND_DISPLAY: '' } })).toBe(1)
  })

  it('uses the display that exists for a single worker', () => {
    expect(countVirtualDisplays({ ...linux, env: { DISPLAY: ':0' } })).toBe(0)
    expect(countVirtualDisplays({ ...linux, env: { WAYLAND_DISPLAY: 'wayland-0' } })).toBe(0)
    expect(countVirtualDisplays({ ...linux, platform: 'darwin' })).toBe(0)
    expect(countVirtualDisplays({ ...linux, platform: 'win32' })).toBe(0)
  })

  it('gives every one of several workers its own display, whatever the host has', () => {
    expect(countVirtualDisplays({ ...linux, workers: 2, env: { DISPLAY: ':0' } })).toBe(2)
  })
})

describe('resolveWorkerCliContractWorkers', () => {
  // The macOS runner has three cores. Windows runs the suite nowhere in CI, so it stays serial.
  it.each([
    ['linux', 3],
    ['darwin', 2],
    ['win32', 1],
    ['freebsd', 1],
  ])('runs the contracts on %s with %i worker(s)', (platform, expected) => {
    expect(resolveWorkerCliContractWorkers(platform)).toBe(expected)
  })

  it('is the worker count of the contract config, which never retries', async () => {
    const source = await readFile(
      resolve(rootDir, 'tests/contract/worker-cli/playwright.config.ts'),
      'utf8',
    )
    expect(source).toContain('workers: resolveWorkerCliContractWorkers(process.platform)')
    expect(source).toMatch(/^ {2}retries: 0,$/m)
  })
})

/**
 * Where a workflow sets OPENCOVE_E2E_WORKERS, as `job:step=value`. A job-level setting has an
 * empty step and a workflow-level one an empty job.
 */
function stepsSettingWorkers(workflow: string): string[] {
  const found: string[] = []
  let job = ''
  let step = ''
  for (const line of workflow.split('\n')) {
    const jobStart = /^ {2}([a-z0-9-]+):$/.exec(line)?.[1]
    if (jobStart) {
      job = jobStart
      step = ''
    }
    step = /^ {6}- name: (.+)$/.exec(line)?.[1] ?? step
    const value = /^\s*OPENCOVE_E2E_WORKERS: (.+)$/.exec(line)?.[1]
    if (value) {
      found.push(`${job}:${step}=${value}`)
    }
  }
  return found
}

describe('CI worker count', () => {
  it('runs two workers in the Ubuntu shard step only', async () => {
    const workflowDir = resolve(rootDir, '.github/workflows')
    const files = (await readdir(workflowDir)).filter(name => /\.ya?ml$/.test(name)).sort()
    const settings = await Promise.all(
      files.map(async name => ({
        name,
        steps: stepsSettingWorkers(await readFile(resolve(workflowDir, name), 'utf8')),
      })),
    )
    // The per-worker displays exist on Linux only, and the repeat of the changed specs keeps
    // one worker, so no other step, job or workflow sets it.
    expect(settings.filter(({ steps }) => steps.length)).toEqual([
      { name: 'ci.yml', steps: ["e2e-ubuntu:E2E tests (shard)='2'"] },
    ])
  })

  it('finds the setting in the step that holds it', () => {
    const workflow = [
      'env:',
      "  OPENCOVE_E2E_WORKERS: '4'",
      'jobs:',
      '  e2e-ubuntu:',
      '    steps:',
      '      - name: E2E tests (shard)',
      '        env:',
      "          OPENCOVE_E2E_WORKERS: '2'",
      '      - name: Repeat the changed E2E specs (shard)',
      '        env:',
      "          OPENCOVE_E2E_WORKERS: '2'",
      '  ci-macos:',
      '    env:',
      "      OPENCOVE_E2E_WORKERS: '3'",
    ].join('\n')
    expect(stepsSettingWorkers(workflow)).toEqual([
      ":='4'",
      "e2e-ubuntu:E2E tests (shard)='2'",
      "e2e-ubuntu:Repeat the changed E2E specs (shard)='2'",
      "ci-macos:='3'",
    ])
  })
})
