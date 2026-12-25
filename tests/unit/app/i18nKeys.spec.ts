// @vitest-environment node

import { readFileSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { en } from '../../../src/app/renderer/i18n/locales/en'
import { zhCN } from '../../../src/app/renderer/i18n/locales/zh-CN'

const SOURCES = resolve(__dirname, '../../../src')

function keysOf(messages: object, prefix = ''): string[] {
  return Object.entries(messages).flatMap(([key, value]) =>
    typeof value === 'string' ? [`${prefix}${key}`] : keysOf(value as object, `${prefix}${key}.`),
  )
}

/** Every key a `t(…)` call spells out, a choice between two included. */
function readUsedKeys(): string[] {
  const used = new Set<string>()
  for (const file of readdirSync(SOURCES, { recursive: true, encoding: 'utf8' })) {
    if (!/\.tsx?$/.test(file) || /\.spec\.tsx?$/.test(file)) {
      continue
    }
    for (const [call] of readFileSync(join(SOURCES, file), 'utf8').matchAll(/\bt\([^()`]*[,)]/g)) {
      for (const [, key] of call.matchAll(/(?<!=== )'(\w+(?:\.[\w-]+)+)'/g)) {
        used.add(key!)
      }
    }
  }
  return [...used]
}

describe('interface strings', () => {
  it.each([
    ['en', en],
    ['zh-CN', zhCN],
  ])('has a text in %s for every key the code spells out', (_language, messages) => {
    const known = new Set(keysOf(messages).map(key => key.replace(/_(one|other)$/, '')))
    expect(readUsedKeys().filter(key => !known.has(key))).toEqual([])
  })
})
