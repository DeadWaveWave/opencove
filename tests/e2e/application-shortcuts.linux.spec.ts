import { test } from '@playwright/test'
import { applicationShortcutTests } from './application-shortcuts.helpers'

test.describe('Linux application shortcuts', () => {
  test.skip(process.platform !== 'linux', 'Linux only')
  applicationShortcutTests()
})
