import React, { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { applyUiLanguage } from '../../../src/app/renderer/i18n'
import { QuickCommandsSubsection } from '../../../src/contexts/settings/presentation/renderer/settingsPanel/quickMenu/QuickCommandsSubsection'
import type { QuickCommand } from '../../../src/contexts/settings/domain/agentSettings'

const lint: QuickCommand = {
  id: 'lint',
  title: 'Lint',
  kind: 'terminal',
  command: 'pnpm lint',
  enabled: true,
  pinned: false,
}
const docs: QuickCommand = {
  id: 'docs',
  title: 'Docs',
  kind: 'url',
  url: 'https://example.com',
  enabled: false,
  pinned: true,
}

function Harness({
  initial,
  onChange,
}: {
  initial: QuickCommand[]
  onChange: (next: QuickCommand[]) => void
}) {
  const [commands, setCommands] = useState(initial)
  return (
    <QuickCommandsSubsection
      quickCommands={commands}
      onChangeQuickCommands={next => {
        setCommands(next)
        onChange(next)
      }}
    />
  )
}

describe('Settings > quick commands (the list editor shared with Open in)', () => {
  beforeEach(async () => {
    await applyUiLanguage('en')
  })

  afterEach(() => {
    cleanup()
  })

  function setup(initial: QuickCommand[] = [lint, docs]) {
    const changes: QuickCommand[][] = []
    render(<Harness initial={initial} onChange={next => changes.push(next)} />)
    return changes
  }

  it('lists the commands with their kind', () => {
    setup()

    const list = screen.getByTestId('settings-quick-commands-list')
    expect(list).toHaveTextContent('Lint')
    expect(list).toHaveTextContent('Docs')
    expect(screen.getByTestId('settings-quick-command-enabled-lint')).toBeChecked()
    expect(screen.getByTestId('settings-quick-command-enabled-docs')).not.toBeChecked()
    expect(screen.getByTestId('settings-quick-command-pinned-docs')).toBeChecked()
  })

  it('toggles enabled and pinned, one command at a time', () => {
    const changes = setup()

    fireEvent.click(screen.getByTestId('settings-quick-command-enabled-docs'))
    fireEvent.click(screen.getByTestId('settings-quick-command-pinned-lint'))

    expect(changes[0]).toEqual([lint, { ...docs, enabled: true }])
    expect(changes[1]).toEqual([
      { ...lint, pinned: true },
      { ...docs, enabled: true },
    ])
  })

  it('moves rows up and down and disables the ends', () => {
    const changes = setup()

    expect(screen.getByTestId('settings-quick-command-move-up-lint')).toBeDisabled()
    expect(screen.getByTestId('settings-quick-command-move-down-docs')).toBeDisabled()
    expect(screen.getAllByRole('button', { name: 'Move up' })).toHaveLength(2)

    fireEvent.click(screen.getByTestId('settings-quick-command-move-down-lint'))
    expect(changes[0].map(command => command.id)).toEqual(['docs', 'lint'])
  })

  it('removes a command', () => {
    const changes = setup()

    fireEvent.click(screen.getByTestId('settings-quick-command-remove-lint'))

    expect(changes[0]).toEqual([docs])
  })

  it('adds a terminal command through the editor, and refuses an empty one', () => {
    const changes = setup([])

    fireEvent.click(screen.getByTestId('settings-quick-command-add'))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(changes).toEqual([])
    expect(document.querySelector('.cove-window__error')).not.toBeNull()

    fireEvent.change(document.getElementById('settings-quick-command-title') as HTMLInputElement, {
      target: { value: 'Build' },
    })
    fireEvent.change(
      document.getElementById('settings-quick-command-command') as HTMLTextAreaElement,
      { target: { value: 'pnpm build' } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(changes).toHaveLength(1)
    expect(changes[0][0]).toMatchObject({
      title: 'Build',
      kind: 'terminal',
      command: 'pnpm build',
      enabled: true,
      pinned: false,
    })
    expect(screen.queryByTestId('settings-quick-command-editor-backdrop')).toBeNull()
  })

  it('edits a url command in place and cancels without saving', () => {
    const changes = setup()

    fireEvent.click(screen.getByTestId('settings-quick-command-edit-docs'))
    expect(document.getElementById('settings-quick-command-url')).toHaveValue('https://example.com')
    fireEvent.change(document.getElementById('settings-quick-command-url') as HTMLInputElement, {
      target: { value: 'https://example.org' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(changes).toEqual([])

    fireEvent.click(screen.getByTestId('settings-quick-command-edit-docs'))
    fireEvent.change(document.getElementById('settings-quick-command-url') as HTMLInputElement, {
      target: { value: 'https://example.org' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    expect(changes[0]).toEqual([lint, { ...docs, url: 'https://example.org' }])
  })
})
