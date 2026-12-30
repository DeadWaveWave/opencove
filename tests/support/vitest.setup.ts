/**
 * Vitest 测试环境设置文件
 *
 * 此文件在每个测试文件运行前自动加载
 */
import { readFileSync } from 'node:fs'
import { afterAll, expect } from 'vitest'
import { installMockStorage } from './persistenceTestStorage'
import { recordDomReads } from './unchosenDomRead'

if (typeof window !== 'undefined') {
  await import('@testing-library/jest-dom/vitest')
  const storage = window.localStorage as Partial<Storage> | undefined
  if (
    typeof storage?.getItem !== 'function' ||
    typeof storage.setItem !== 'function' ||
    typeof storage.removeItem !== 'function' ||
    typeof storage.clear !== 'function'
  ) {
    installMockStorage()
  }
} else if (!readFileSync(expect.getState().testPath!, 'utf8').includes('@vitest-environment')) {
  const reads = recordDomReads(globalThis)
  afterAll(() => {
    expect(
      [...reads],
      'The code under test asked for a DOM, and this spec has none. Start the file with ' +
        '`// @vitest-environment happy-dom` to test the browser branch, or with ' +
        '`// @vitest-environment node` if the branch without a DOM is what it tests.',
    ).toEqual([])
  })
}
