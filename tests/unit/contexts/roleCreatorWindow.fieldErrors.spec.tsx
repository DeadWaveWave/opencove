import React from 'react'
import { render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RoleCreatorWindow } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/windows/RoleCreatorWindow'
import type { RoleCreatorState } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/types'

const base: RoleCreatorState = {
  anchor: { x: 0, y: 0 },
  mode: 'create',
  roleId: null,
  name: '',
  description: '',
  promptTemplate: '',
  inputHint: '',
  outputFormat: '',
  isCreating: false,
  error: null,
}

describe('RoleCreatorWindow field errors', () => {
  it('marks every missing required field at once and focuses the first', () => {
    const props = { update: vi.fn(), closeRoleCreator: vi.fn(), createRole: vi.fn() }
    const { rerender } = render(<RoleCreatorWindow roleCreator={base} {...props} />)

    rerender(
      <RoleCreatorWindow
        roleCreator={{
          ...base,
          fieldErrors: { name: 'Name needed', promptTemplate: 'Prompt needed' },
        }}
        {...props}
      />,
    )

    const name = screen.getByTestId('workspace-role-name-input')
    const prompt = screen.getByTestId('workspace-role-prompt-input')
    expect(name).toHaveAttribute('aria-invalid', 'true')
    expect(prompt).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByText('Name needed')).toBeVisible()
    expect(screen.getByText('Prompt needed')).toBeVisible()
    expect(name).toHaveFocus()
  })
})
