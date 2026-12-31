import { expect, it } from 'vitest'
import { toErrorMessage } from '../../../src/app/renderer/shell/utils/format'
import { applyUiLanguage, translate } from '../../../src/app/renderer/i18n'
import {
  terminalSpawnApplicationDescriptor,
  publicTerminalSpawnApplicationError,
} from '../../../src/shared/errors/terminalSpawnErrorReasons'
import { toErrorMessage as toCanvasErrorMessage } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/helpers'
import { createAppError } from '../../../src/shared/errors/appError'

it('keeps fixed recovery guidance across public errors and both UI languages', async () => {
  const descriptor = terminalSpawnApplicationDescriptor('initial_prompt_unsupported')
  expect(publicTerminalSpawnApplicationError({ ...descriptor, debugMessage: 'untrusted' })).toEqual(
    descriptor,
  )
  await applyUiLanguage('en')
  expect(toErrorMessage(createAppError(descriptor))).toContain('Rephrase')
  await applyUiLanguage('zh-CN')
  expect(toErrorMessage(createAppError(descriptor))).toContain('已保留你的文本')
  await applyUiLanguage('en')
})

it.each([
  ['initial_prompt_contains_nul', 'Your text has been kept', '已保留你的文本'],
  ['invalid_spawn_arguments', 'launch settings', '启动设置'],
  ['wsl_arguments_unsupported', 'distribution name', '发行版'],
  ['space_outside_worker_mount', "outside the Worker's mounted folder", '不在 Worker 的挂载目录内'],
  [
    'directory_outside_worker_mount',
    "This folder is outside the Worker's mounted folder",
    '此文件夹不在 Worker 的挂载目录内',
  ],
  [
    'directory_outside_local_mount',
    'This folder is outside the mounted folder on this computer',
    '此文件夹不在本机的挂载目录内',
  ],
] as const)('keeps fixed bilingual guidance for %s', async (reason, en, zh) => {
  const descriptor = terminalSpawnApplicationDescriptor(reason)
  expect(publicTerminalSpawnApplicationError({ ...descriptor, debugMessage: 'untrusted' })).toEqual(
    descriptor,
  )
  await applyUiLanguage('en')
  expect(toErrorMessage(createAppError(descriptor))).toContain(en)
  await applyUiLanguage('zh-CN')
  expect(toErrorMessage(createAppError(descriptor))).toContain(zh)
  await applyUiLanguage('en')
})

// #892 (L5): the refusal is shown as its own sentence, not as a mount-list failure.
it('translates the outside-mount refusal in full, with no mount-list prefix', async () => {
  const descriptor = terminalSpawnApplicationDescriptor('space_outside_worker_mount')
  await applyUiLanguage('en')
  expect(toErrorMessage(createAppError(descriptor))).toBe(
    translate('messages.spaceOutsideWorkerMount'),
  )
  expect(toErrorMessage(createAppError(descriptor))).not.toContain('Failed to load mounts')
  expect(descriptor.debugMessage).toBe(
    "This Space's folder is outside the Worker's mounted folder, so terminals and agents can't start in it. Add a mount for it on the Worker, or move the Space into a mounted folder.",
  )
  expect(translate('messages.spaceOutsideWorkerMount')).toBe(descriptor.debugMessage)
  await applyUiLanguage('zh-CN')
  expect(translate('messages.spaceOutsideWorkerMount')).toBe(
    '此 Space 的文件夹不在 Worker 的挂载目录内，无法在其中启动终端或 Agent。请在 Worker 上为它添加挂载，或把 Space 移到已挂载的文件夹内。',
  )
  await applyUiLanguage('en')
})

// The location of a Space decides, so another location of the project does not help a window in it.
it.each([
  ['directory_outside_local_mount', /move this one out of the Space\.$/, /移出该 Space。$/],
  [
    'directory_outside_worker_mount',
    /add the folder to the project as a location, and move this one out if it is in a Space\.$/,
    /添加为项目的位置；如果此窗口在 Space 中，还要把它移出该 Space。$/,
  ],
] as const)('says for %s what helps a window in a Space', async (reason, en, zh) => {
  const error = createAppError(terminalSpawnApplicationDescriptor(reason))
  await applyUiLanguage('en')
  expect(toErrorMessage(error)).toMatch(en)
  await applyUiLanguage('zh-CN')
  expect(toErrorMessage(error)).toMatch(zh)
  await applyUiLanguage('en')
})

// B8: the canvas formatter says it in the UI language too, never the English registry text.
it.each([
  ['space_outside_worker_mount', 'messages.spaceOutsideWorkerMount', '不在 Worker 的挂载目录内'],
  [
    'directory_outside_worker_mount',
    'messages.directoryOutsideWorkerMount',
    '不在 Worker 的挂载目录内',
  ],
  ['directory_outside_local_mount', 'messages.directoryOutsideLocalMount', '不在本机的挂载目录内'],
] as const)(
  'translates the refusal %s in the canvas formatter, in both languages',
  async (reason, key, zh) => {
    const descriptor = terminalSpawnApplicationDescriptor(reason)
    const error = createAppError(descriptor)
    await applyUiLanguage('zh-CN')
    expect(toCanvasErrorMessage(error)).toBe(translate(key))
    expect(toCanvasErrorMessage(error)).toContain(zh)
    expect(toCanvasErrorMessage(error.toDescriptor())).toContain(zh)
    await applyUiLanguage('en')
    expect(toCanvasErrorMessage(error)).toBe(translate(key))
    expect(translate(key)).toBe(descriptor.debugMessage)
  },
)
