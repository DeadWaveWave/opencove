import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  CheckIcon,
  CloseIcon,
  FocusIcon,
  SearchIcon,
  ServerIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import { Dialog } from '@app/renderer/components/ui/Dialog'
import { StatusPill } from '@app/renderer/components/ui/StatusPill'
import { useCompactViewport } from '@app/renderer/components/useCompactViewport'
import { ProjectIcon } from './ProjectIcon'
import { normalizeQuery, rankCommandSections, type CommandCenterItem } from './commandCenterModel'
import { useCommandCenterSections, type CommandCenterActions } from './useCommandCenterSections'
import type { WorkspaceState } from '@contexts/workspace/presentation/renderer/types'

export function CommandCenter({
  isOpen,
  activeWorkspace,
  workspaces,
  projectIds,
  isPrimarySidebarCollapsed,
  onClose,
  onOpenSettings,
  onOpenWorkspaceSearch,
  onOpenSpaceArchives,
  onTogglePrimarySidebar,
  onAddWorkspace,
  onSelectWorkspace,
  onSelectSpace,
  onSelectNode,
}: {
  isOpen: boolean
  activeWorkspace: WorkspaceState | null
  workspaces: WorkspaceState[]
  projectIds?: readonly string[]
  isPrimarySidebarCollapsed: boolean
  onClose: () => void
  onOpenSettings: () => void
  onOpenWorkspaceSearch: () => void
  onOpenSpaceArchives: () => void
  onTogglePrimarySidebar: () => void
  onAddWorkspace: () => void
  onSelectWorkspace: (workspaceId: string) => void
  onSelectSpace: (spaceId: string | null) => void
  onSelectNode: (workspaceId: string, nodeId: string) => void
}): React.JSX.Element | null {
  const { t } = useTranslation()
  const compact = useCompactViewport()
  const resultsId = useId()
  const closeRef = useRef<HTMLButtonElement | null>(null)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const [query, setQuery] = useState('')
  const [activeItemId, setActiveItemId] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map())
  const interactionModeRef = useRef<'keyboard' | 'pointer'>('keyboard')

  const activeSpace =
    activeWorkspace?.spaces.find(space => space.id === activeWorkspace.activeSpaceId) ?? null
  const actions = useMemo<CommandCenterActions>(
    () => ({
      onOpenSettings,
      onOpenWorkspaceSearch,
      onOpenSpaceArchives,
      onTogglePrimarySidebar,
      onAddWorkspace,
      onSelectWorkspace,
      onSelectSpace,
      onSelectNode,
    }),
    [
      onAddWorkspace,
      onOpenSettings,
      onOpenSpaceArchives,
      onOpenWorkspaceSearch,
      onSelectNode,
      onSelectSpace,
      onSelectWorkspace,
      onTogglePrimarySidebar,
    ],
  )
  const baseSections = useCommandCenterSections({
    isOpen,
    activeWorkspace,
    workspaces,
    projectIds,
    isPrimarySidebarCollapsed,
    actions,
  })

  const sections = useMemo(() => rankCommandSections(baseSections, query), [baseSections, query])
  const flattenedItems = useMemo(() => sections.flatMap(section => section.items), [sections])
  const selectedItem = useMemo(() => {
    if (flattenedItems.length === 0) {
      return null
    }

    if (activeItemId) {
      return flattenedItems.find(item => item.id === activeItemId) ?? flattenedItems[0]
    }

    return flattenedItems[0]
  }, [activeItemId, flattenedItems])

  useLayoutEffect(() => {
    if (isOpen) {
      setQuery('')
      setActiveItemId(null)
      interactionModeRef.current = 'keyboard'
    }
  }, [isOpen])

  // Mobile dismissal returns to navigation without reopening a terminal's soft keyboard.
  returnFocusRef.current = compact
    ? document.querySelector<HTMLElement>('[data-testid="app-header-command-center"]')
    : null

  useEffect(() => {
    const list = resultsRef.current
    const item = selectedItem ? itemRefs.current.get(selectedItem.id) : null
    if (!isOpen || !list || !item || interactionModeRef.current !== 'keyboard') {
      return
    }
    const listRect = list.getBoundingClientRect()
    const itemRect = item.getBoundingClientRect()
    if (itemRect.top < listRect.top) {
      list.scrollTop -= listRect.top - itemRect.top
    } else if (itemRect.bottom > listRect.bottom) {
      list.scrollTop += itemRect.bottom - listRect.bottom
    }
  }, [isOpen, selectedItem])

  const activateItem = (item: CommandCenterItem): void => {
    onClose()
    item.onSelect()
  }

  if (!isOpen) {
    return null
  }

  return (
    <Dialog
      open={isOpen}
      onDismiss={onClose}
      className="command-center"
      backdropClassName="command-center-backdrop"
      backdropTestId="command-center-backdrop"
      data-testid="command-center"
      aria-label={t('commandCenter.title')}
      initialFocusRef={compact ? closeRef : inputRef}
      returnFocus={returnFocusRef}
      fallbackReturnFocusSelector='[data-testid="app-header-command-center"]'
      inertRootSelector=".app-shell"
    >
      <div className="command-center__input-row">
        <SearchIcon size={18} className="command-center__search-icon" />
        <input
          ref={inputRef}
          className="command-center__input"
          value={query}
          aria-label={t('commandCenter.title')}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded="true"
          aria-controls={resultsId}
          aria-activedescendant={selectedItem ? `${resultsId}-${selectedItem.id}` : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder={t('commandCenter.placeholder')}
          data-testid="command-center-input"
          onChange={event => {
            setQuery(event.target.value)
            setActiveItemId(null)
          }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) {
              return
            }

            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              interactionModeRef.current = 'keyboard'
              event.preventDefault()
              if (flattenedItems.length === 0) {
                return
              }

              const currentIndex = selectedItem
                ? flattenedItems.findIndex(item => item.id === selectedItem.id)
                : -1
              const delta = event.key === 'ArrowDown' ? 1 : -1
              const nextIndex =
                currentIndex === -1
                  ? 0
                  : (currentIndex + delta + flattenedItems.length) % flattenedItems.length
              setActiveItemId(flattenedItems[nextIndex].id)
              return
            }

            if (event.key === 'Enter') {
              const currentQuery = normalizeQuery(event.currentTarget.value)
              // Use the input value even before React commits the final keystroke.
              const currentFlattenedItems = rankCommandSections(baseSections, currentQuery).flatMap(
                section => section.items,
              )
              const currentSelectedItem =
                currentFlattenedItems.length === 0
                  ? null
                  : activeItemId
                    ? (currentFlattenedItems.find(item => item.id === activeItemId) ??
                      currentFlattenedItems[0])
                    : currentFlattenedItems[0]

              if (!currentSelectedItem) {
                return
              }
              interactionModeRef.current = 'keyboard'
              event.preventDefault()
              activateItem(currentSelectedItem)
            }
          }}
        />

        <button
          ref={closeRef}
          type="button"
          className="command-center__close"
          aria-label={t('common.close')}
          title={t('common.close')}
          data-testid="command-center-close"
          onClick={onClose}
        >
          <CloseIcon size={18} />
        </button>
      </div>
      {activeWorkspace ? (
        <div className="command-center__context">
          <span>
            <ProjectIcon iconId={activeWorkspace.iconId} isExpanded />
            <span>{activeWorkspace.name}</span>
          </span>
          {activeSpace ? (
            <>
              <span className="command-center__context-divider" aria-hidden="true">
                /
              </span>
              <span data-cove-label-color={activeSpace.labelColor ?? undefined}>
                <FocusIcon size={18} />
                <span>{activeSpace.name}</span>
              </span>
            </>
          ) : null}
        </div>
      ) : null}

      <div
        className="command-center__results"
        ref={resultsRef}
        id={resultsId}
        aria-label={t('commandCenter.title')}
        role="listbox"
        onMouseMove={() => {
          interactionModeRef.current = 'pointer'
        }}
      >
        {sections.length === 0 ? (
          <div className="command-center__empty" role="status">
            {t('commandCenter.empty')}
          </div>
        ) : null}

        {sections.map(section => (
          <div
            key={section.id}
            className="command-center__section"
            role="group"
            aria-labelledby={`${resultsId}-section-${section.id}`}
          >
            <div
              id={`${resultsId}-section-${section.id}`}
              className="command-center__section-label"
            >
              {section.label}
            </div>
            <div className="command-center__section-items">
              {section.items.map(item => {
                const isSelected = selectedItem?.id === item.id
                return (
                  <button
                    key={item.id}
                    id={`${resultsId}-${item.id}`}
                    tabIndex={-1}
                    data-cove-label-color={item.labelColor ?? undefined}
                    data-tone={item.tone}
                    aria-keyshortcuts={item.shortcut?.ariaKeyShortcuts}
                    aria-current={item.isCurrent ? 'location' : undefined}
                    type="button"
                    className={`command-center__item ${isSelected ? 'command-center__item--selected' : ''}`}
                    data-testid={`command-center-item-${item.id}`}
                    ref={element => {
                      if (!element) {
                        itemRefs.current.delete(item.id)
                        return
                      }
                      itemRefs.current.set(item.id, element)
                    }}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => {
                      if (interactionModeRef.current !== 'pointer') {
                        return
                      }
                      setActiveItemId(item.id)
                    }}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => activateItem(item)}
                  >
                    <span className="command-center__item-icon" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className="command-center__item-text">
                      <span className="command-center__item-title">{item.title}</span>
                      {item.subtitle ? (
                        <span className="command-center__item-subtitle">{item.subtitle}</span>
                      ) : null}
                    </span>
                    {item.status ? (
                      <StatusPill tone={item.status.tone} className="command-center__item-status">
                        {item.status.label}
                      </StatusPill>
                    ) : item.trailing ? (
                      <span className="command-center__item-trailing">{item.trailing}</span>
                    ) : null}
                    {item.shortcut ? (
                      <kbd className="command-center__item-shortcut" aria-hidden="true">
                        {item.shortcut.label}
                      </kbd>
                    ) : null}
                    {item.remoteLabel ? (
                      <span
                        className="command-center__remote"
                        aria-label={`${t('sidebar.remoteProject')}: ${item.remoteLabel}`}
                        title={item.remoteLabel}
                      >
                        <ServerIcon size={12} />
                      </span>
                    ) : null}
                    {item.showCurrentMarker ? (
                      <CheckIcon className="command-center__current" size={12} />
                    ) : null}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>
    </Dialog>
  )
}
