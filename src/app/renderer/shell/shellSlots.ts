import { createContext, useCallback, useContext, useMemo, useState } from 'react'

/**
 * Places in the shell the canvas fills with its own controls, so nothing has to float over the
 * windows: its create tools in the top bar, its map and zoom in the sidebar.
 */
export type ShellSlotName = 'canvas-tools' | 'canvas-navigator'

interface ShellSlots {
  elements: Readonly<Partial<Record<ShellSlotName, HTMLElement>>>
  offer: (name: ShellSlotName, element: HTMLElement | null) => void
}

export const ShellSlotsContext = createContext<ShellSlots | null>(null)

/** The shell's slots, held by its root. */
export function useShellSlotsState(): ShellSlots {
  const [elements, setElements] = useState<ShellSlots['elements']>({})
  const offer = useCallback((name: ShellSlotName, element: HTMLElement | null) => {
    setElements(previous => {
      if ((previous[name] ?? null) === element) {
        return previous
      }
      const next = { ...previous }
      if (element) {
        next[name] = element
      } else {
        delete next[name]
      }
      return next
    })
  }, [])
  return useMemo(() => ({ elements, offer }), [elements, offer])
}

/**
 * The element to portal into, or `null` while the shell does not offer the slot (the sidebar is
 * closed, the window is narrow, or there is no shell); the canvas then floats the controls itself.
 */
export function useShellSlot(name: ShellSlotName): HTMLElement | null {
  return useContext(ShellSlotsContext)?.elements[name] ?? null
}

/** A ref for the element that offers a slot; unmounting it withdraws the slot. */
export function useShellSlotRef(name: ShellSlotName): (element: HTMLElement | null) => void {
  const offer = useContext(ShellSlotsContext)?.offer
  return useCallback(element => offer?.(name, element), [name, offer])
}
