import React, { useEffect, useState } from 'react'
import { Button } from '@app/renderer/components/ui/Button'
import { FolderPlusIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { canDropFolders, readDroppedFolder } from '@contexts/workspace/presentation/renderer'
import { useAppStore } from '../store/useAppStore'
import { CoveScene } from './CoveScene'

/** The scene's fade into the canvas, as long as `first-run-leave` in first-run.css. */
const LEAVE_MS = 240

export interface FirstRunActions {
  /** The button the add-project popover opens under, wherever it was asked for. */
  addProjectButtonRef: React.RefObject<HTMLButtonElement | null>
  onAddProject: () => void
  onDropFolder: (path: string) => void
  onRejectDrop: (message: string) => void
}

/**
 * What the window shows while there is no project: a sea cave, the name, and the one thing to do.
 * Once the first project is there the scene stays for a moment and fades into its canvas.
 */
export function FirstRunScreen({
  isShown,
  isCovered,
  ...actions
}: FirstRunActions & { isShown: boolean; isCovered: boolean }): React.JSX.Element | null {
  const [isMounted, setIsMounted] = useState(isShown)
  if (isShown && !isMounted) {
    setIsMounted(true)
  }
  useEffect(() => {
    if (isShown) {
      return undefined
    }
    const timer = window.setTimeout(() => setIsMounted(false), LEAVE_MS)
    return () => window.clearTimeout(timer)
  }, [isShown])

  if (!isMounted) {
    return null
  }
  return (
    <div
      className={`first-run${isShown ? '' : ' first-run--leaving'}`}
      data-testid="first-run"
      inert={!isShown}
    >
      <CoveScene isCovered={isCovered} />
      <FirstRunContent {...actions} />
    </div>
  )
}

function FirstRunContent({
  addProjectButtonRef,
  onAddProject,
  onDropFolder,
  onRejectDrop,
}: FirstRunActions): React.JSX.Element {
  const { t } = useTranslation()
  const persistNotice = useAppStore(state => state.persistNotice)
  const [isDropTarget, setIsDropTarget] = useState(false)
  const canDrop = canDropFolders()

  return (
    <div
      className="first-run__stage"
      onDragOver={event => {
        if (!canDrop || !event.dataTransfer.types.includes('Files')) {
          return
        }
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
        setIsDropTarget(true)
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setIsDropTarget(false)
        }
      }}
      onDrop={event => {
        if (!canDrop || !event.dataTransfer.types.includes('Files')) {
          return
        }
        event.preventDefault()
        setIsDropTarget(false)
        const path = readDroppedFolder(event.dataTransfer)
        if (path) {
          onDropFolder(path)
        } else {
          onRejectDrop(t('firstRun.dropNeedsFolder'))
        }
      }}
    >
      <div className="first-run__content">
        <h1 className="first-run__wordmark">OpenCove</h1>
        <p className="first-run__line">
          {isDropTarget
            ? t('firstRun.dropToAdd')
            : canDrop
              ? t('firstRun.chooseOrDrop')
              : t('firstRun.choose')}
        </p>
        <Button
          ref={addProjectButtonRef}
          className="first-run__add"
          data-testid="first-run-add-project"
          onClick={() => onAddProject()}
        >
          <FolderPlusIcon size={18} />
          {t('firstRun.addProject')}
        </Button>
      </div>
      {persistNotice ? (
        <p className="first-run__notice" role="status">
          {persistNotice.message}
        </p>
      ) : null}
    </div>
  )
}
