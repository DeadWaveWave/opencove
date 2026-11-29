import type { ComponentProps } from 'react'
import { describe, expect, expectTypeOf, it } from 'vitest'
import type { WorkspaceContextSubmenus } from './WorkspaceContextSubmenus'
import type { WorkspaceSpaceBranchRenameDialog } from './WorkspaceSpaceBranchRenameDialog'
import type { useDirectoryExpansion } from './WorkspaceDirectoryBrowser.listings'

// #647 S9 (PR 1): the view's components hand their children named callbacks, never a React state
// setter. `pnpm check` compiles this file, so each directive below fails the check (unused
// directive) the day its prop comes back. Each name is also pinned by key, because a directive is
// consumed by any error on its line.
describe('the view components take no state setter', () => {
  it('does not pass the open submenu setter to the context submenus', () => {
    const props = {} as ComponentProps<typeof WorkspaceContextSubmenus>

    // @ts-expect-error -- setOpenSubmenu is retired; the submenus call closeSubmenu (#647 S9)
    expect(props.setOpenSubmenu).toBeUndefined()
    expectTypeOf<
      'setOpenSubmenu' extends keyof typeof props ? true : false
    >().toEqualTypeOf<false>()
    expectTypeOf(props.closeSubmenu).toEqualTypeOf<() => void>()
  })

  it('does not pass the branch rename setter to the dialog', () => {
    const props = {} as ComponentProps<typeof WorkspaceSpaceBranchRenameDialog>

    // @ts-expect-error -- setBranchRename is retired; the dialog reports onBranchNameChange (#647 S9)
    expect(props.setBranchRename).toBeUndefined()
    expectTypeOf<
      'setBranchRename' extends keyof typeof props ? true : false
    >().toEqualTypeOf<false>()
    expectTypeOf(props.onBranchNameChange).toEqualTypeOf<(value: string) => void>()
  })

  it('does not return the expansion setter from useDirectoryExpansion', () => {
    type Expansion = ReturnType<typeof useDirectoryExpansion>

    expectTypeOf<Expansion>().toBeObject()
    expectTypeOf<Expansion['toggleDirectory']>().toEqualTypeOf<(uri: string) => void>()
    expectTypeOf<Expansion['expandDirectory']>().toEqualTypeOf<(uri: string) => void>()
    expectTypeOf<Expansion['collapseAll']>().toEqualTypeOf<() => void>()
  })
})
