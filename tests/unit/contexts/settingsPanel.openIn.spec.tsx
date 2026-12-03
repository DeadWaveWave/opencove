import React from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { OpenInSection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/OpenInSection'
import type { OpenTarget } from '../../../src/shared/contracts/dto'

const rider: OpenTarget = {
  id: 'rider',
  name: 'Rider',
  program: 'C:\\Program Files\\JetBrains\\rider64.exe',
  args: ['{match:*.sln}'],
  enabled: true,
}
const code: OpenTarget = {
  id: 'code',
  name: 'Code',
  program: 'code',
  args: [],
  enabled: false,
}

function installApi(
  targets: OpenTarget[],
  options: { recoveredFromCorruption?: boolean; writeResult?: unknown } = {},
) {
  const readOpenTargets = vi.fn(async () => ({
    targets,
    recoveredFromCorruption: options.recoveredFromCorruption ?? false,
  }))
  const writeOpenTargets = vi.fn(
    async (input: { targets: OpenTarget[] }) =>
      options.writeResult ?? { ok: true, targets: input.targets },
  )
  Object.defineProperty(window, 'opencoveApi', {
    configurable: true,
    value: { workspace: { readOpenTargets, writeOpenTargets } },
  })
  return { readOpenTargets, writeOpenTargets }
}

async function renderSection() {
  render(<OpenInSection />)
  await waitFor(() => expect(screen.queryByTestId('settings-open-in-loading')).toBeNull())
}

function field(id: string): HTMLInputElement | HTMLTextAreaElement {
  return document.getElementById(id) as HTMLInputElement | HTMLTextAreaElement
}

function fillEditor(values: { name?: string; program?: string; args?: string }) {
  if (values.name !== undefined) {
    fireEvent.change(field('settings-open-in-name'), { target: { value: values.name } })
  }
  if (values.program !== undefined) {
    fireEvent.change(field('settings-open-in-program'), { target: { value: values.program } })
  }
  if (values.args !== undefined) {
    fireEvent.change(field('settings-open-in-args'), { target: { value: values.args } })
  }
}

describe('Settings > Open in', () => {
  beforeEach(async () => {
    await applyUiLanguage('en')
  })

  afterEach(() => {
    cleanup()
    delete (window as { opencoveApi?: unknown }).opencoveApi
    vi.restoreAllMocks()
  })

  it('lists the stored targets in their order', async () => {
    installApi([rider, code])
    await renderSection()

    const list = screen.getByTestId('settings-open-in-list')
    expect(within(list).getByText('Rider')).toBeVisible()
    expect(within(list).getByText('Code')).toBeVisible()
    expect(screen.getByTestId('settings-open-in-enabled-rider')).toBeChecked()
    expect(screen.getByTestId('settings-open-in-enabled-code')).not.toBeChecked()
  })

  it('adds a target with one argument per line and saves it', async () => {
    const { writeOpenTargets } = installApi([rider])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({
      name: '  Notepad  ',
      program: 'notepad.exe',
      args: '--new-window\n{path}\n',
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(writeOpenTargets).toHaveBeenCalledTimes(1))
    expect(writeOpenTargets).toHaveBeenCalledWith({
      targets: [
        rider,
        {
          id: expect.any(String),
          name: 'Notepad',
          program: 'notepad.exe',
          args: ['--new-window', '{path}'],
          enabled: true,
        },
      ],
    })
    await waitFor(() => expect(screen.getByText('Notepad')).toBeVisible())
  })

  it('edits a target in place', async () => {
    const { writeOpenTargets } = installApi([rider, code])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-edit-rider'))
    expect(field('settings-open-in-args').value).toBe('{match:*.sln}')
    fillEditor({ name: 'Rider 2025', args: '{match:*.sln}\n--line\n3' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(writeOpenTargets).toHaveBeenCalledTimes(1))
    expect(writeOpenTargets).toHaveBeenCalledWith({
      targets: [{ ...rider, name: 'Rider 2025', args: ['{match:*.sln}', '--line', '3'] }, code],
    })
  })

  it('removes a target', async () => {
    const { writeOpenTargets } = installApi([rider, code])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-remove-rider'))

    await waitFor(() => expect(writeOpenTargets).toHaveBeenCalledWith({ targets: [code] }))
    await waitFor(() => expect(screen.queryByText('Rider')).toBeNull())
  })

  it('switches a target on and off', async () => {
    const { writeOpenTargets } = installApi([rider, code])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-enabled-code'))

    await waitFor(() =>
      expect(writeOpenTargets).toHaveBeenCalledWith({
        targets: [rider, { ...code, enabled: true }],
      }),
    )
  })

  it('moves a target up and down, and disables the moves at the ends', async () => {
    const { writeOpenTargets } = installApi([rider, code])
    await renderSection()

    expect(screen.getByTestId('settings-open-in-move-up-rider')).toBeDisabled()
    expect(screen.getByTestId('settings-open-in-move-down-code')).toBeDisabled()

    fireEvent.click(screen.getByTestId('settings-open-in-move-down-rider'))

    await waitFor(() => expect(writeOpenTargets).toHaveBeenCalledWith({ targets: [code, rider] }))
  })

  it('shows field errors in the editor and saves nothing', async () => {
    const { writeOpenTargets } = installApi([])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: ' ', program: '', args: 'ok\n{nope}' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(document.getElementById('settings-open-in-name-error')).toHaveTextContent(
      'Enter a name.',
    )
    expect(document.getElementById('settings-open-in-program-error')).toHaveTextContent(
      'Enter a program.',
    )
    expect(document.getElementById('settings-open-in-args-error')).toHaveTextContent('Line 2')
    expect(writeOpenTargets).not.toHaveBeenCalled()
  })

  it('keeps the editor open with the error when Main rejects the write', async () => {
    installApi([], {
      writeResult: { ok: false, errors: [{ index: 0, field: 'program', reason: 'too_long' }] },
    })
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'X', program: 'x' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(document.getElementById('settings-open-in-program-error')).toHaveTextContent(
        'Too long.',
      ),
    )
    expect(screen.queryByTestId('settings-open-in-list')?.textContent ?? '').not.toContain('X')
  })

  it('says so when a corrupt list was set aside', async () => {
    installApi([], { recoveredFromCorruption: true })
    await renderSection()

    expect(screen.getByTestId('settings-open-in-recovered')).toBeVisible()
  })

  it('has no Test button and no drag handles', async () => {
    installApi([rider])
    await renderSection()

    expect(screen.queryByRole('button', { name: /test/i })).toBeNull()
    expect(document.querySelector('[draggable="true"]')).toBeNull()
  })

  it('explains that the desktop app is needed when the bridge is not there (web)', async () => {
    render(<OpenInSection />)

    expect(await screen.findByTestId('settings-open-in-unavailable')).toBeVisible()
    expect(screen.queryByTestId('settings-open-in-add')).toBeNull()
  })

  it('is available in Chinese too', async () => {
    await applyUiLanguage('zh-CN')
    installApi([rider])
    await renderSection()

    expect(screen.getByTestId('settings-open-in-add')).not.toHaveTextContent('Add')
  })

  it('says the list could not be read when Main fails to read it, and offers no way to save over it', async () => {
    const { writeOpenTargets, readOpenTargets } = installApi([rider])
    readOpenTargets.mockRejectedValueOnce(new Error('EBUSY'))
    await renderSection()

    expect(screen.getByTestId('settings-open-in-unreadable')).toHaveTextContent(
      'Could not read the list.',
    )
    expect(screen.queryByTestId('settings-open-in-add')).toBeNull()
    expect(screen.queryByTestId('settings-open-in-list')).toBeNull()
    expect(writeOpenTargets).not.toHaveBeenCalled()
  })

  it('keeps saying a corrupt list was set aside until a save replaces it', async () => {
    const { writeOpenTargets } = installApi([], { recoveredFromCorruption: true })
    await renderSection()
    expect(screen.getByTestId('settings-open-in-recovered')).toBeVisible()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'Notepad', program: 'notepad.exe' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(writeOpenTargets).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByTestId('settings-open-in-recovered')).toBeNull())
  })

  it('asks for a full path or a command name when the program is a relative path', async () => {
    const { writeOpenTargets } = installApi([])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'Tool', program: 'bin/tool.sh' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(document.getElementById('settings-open-in-program-error')).toHaveTextContent(
      'Use a full path or a command name.',
    )
    expect(writeOpenTargets).not.toHaveBeenCalled()
  })

  it.each([
    ['too_many', 'Too many.'],
    ['invalid_characters', 'Contains characters that are not allowed.'],
  ])('shows the Main error %s as "%s"', async (reason, message) => {
    installApi([], {
      writeResult: { ok: false, errors: [{ index: 0, field: 'args', reason }] },
    })
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'X', program: 'x' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(document.getElementById('settings-open-in-args-error')).toHaveTextContent(message),
    )
  })

  it('reads Windows line breaks in the Arguments box as one argument per line', async () => {
    const { writeOpenTargets } = installApi([])
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'X', program: 'x', args: '--a\r\n{path}\r\n' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(writeOpenTargets).toHaveBeenCalledWith({
        targets: [expect.objectContaining({ args: ['--a', '{path}'] })],
      }),
    )
  })

  it('shows a Main failure to save and keeps the editor open', async () => {
    const { writeOpenTargets } = installApi([])
    writeOpenTargets.mockRejectedValueOnce(new Error('disk full'))
    await renderSection()

    fireEvent.click(screen.getByTestId('settings-open-in-add'))
    fillEditor({ name: 'X', program: 'x' })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByTestId('settings-open-in-error')).toHaveTextContent(
      'Could not save the list.',
    )
    expect(field('settings-open-in-name').value).toBe('X')
  })
})
