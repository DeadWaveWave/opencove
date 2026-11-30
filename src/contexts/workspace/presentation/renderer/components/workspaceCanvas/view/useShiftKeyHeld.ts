import { useEffect, useState } from 'react'
import { isEditableDomTarget } from '../domTargets'

/**
 * Whether the Shift key is held, for React Flow's `selectionOnDrag` and `panOnDrag`. It is input
 * observation of the device, so the view owns it as private state (#647 S9): no other hook holds a
 * ref or a setter into it, and a pointer handler reads `event.shiftKey` of the event it handles.
 *
 * The blur reset is skipped in the test build, where the E2E harness presses Shift and then moves
 * focus between windows.
 */
export function useShiftKeyHeld(): boolean {
  const [isHeld, setIsHeld] = useState(false)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Shift' && !isEditableDomTarget(event.target)) {
        setIsHeld(true)
      }
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key === 'Shift') {
        setIsHeld(false)
      }
    }
    const handleBlur = () => setIsHeld(false)

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('keyup', handleKeyUp)
    const resetOnBlur = window.opencoveApi?.meta?.isTest !== true
    if (resetOnBlur) {
      window.addEventListener('blur', handleBlur)
    }

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('keyup', handleKeyUp)
      if (resetOnBlur) {
        window.removeEventListener('blur', handleBlur)
      }
    }
  }, [])

  return isHeld
}
