import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  MaximizeIcon,
  MinimizeIcon,
  PinIcon,
  PinOffIcon,
  RefreshIcon,
  StopIcon,
} from '@app/renderer/components/ui/pixelIcons'
import { PixelSpinner } from '@app/renderer/components/ui/PixelSpinner'
import { useTranslation } from '@app/renderer/i18n'
import { resolveBrowserNavigationTarget } from '@contexts/settings/domain/browserSettings'
import type { WebsiteWindowSessionMode } from '@shared/contracts/dto'
import { NodeResizeHandles } from './shared/NodeResizeHandles'
import { NodeKindIcon } from './shared/NodeKindIcon'
import { useWindowPresentationHidden } from './shared/WindowCollapseButton'
import { WindowHeader } from './shared/WindowHeader'
import { IconButton } from '@app/renderer/components/ui/IconButton'
import { useNodeFrameResize } from '../utils/nodeFrameResize'
import { resolveCanonicalNodeMinSize } from '../utils/workspaceNodeSizing'
import { useWebsiteWindowStore } from '../store/useWebsiteWindowStore'
import { useWebsiteNodeNativeView } from './WebsiteNode.nativeView'
import { useWebsiteNodeFrameConstraints } from './WebsiteNode.frame'
import { WebsiteNodeBody } from './WebsiteNode.body'
import { WebsiteNodeBrowserTools } from './WebsiteNode.browserTools'
import { useWebsiteNodeLiveSync } from './WebsiteNode.liveSync'
import type { WebsiteNodeProps } from './WebsiteNode.types'
import { isWindowHeader } from './shared/windowTitleGesture'

export function WebsiteNode({
  nodeId,
  title,
  url,
  pinned,
  sessionMode,
  profileId,
  browserMode,
  browserDefaultMode,
  browserSearchEngine,
  cardsEnabled,
  isFullscreen,
  previousFrame,
  labelColor,
  position,
  width,
  height,
  onClose,
  onResize,
  onInteractionStart,
  onUrlCommit,
  onPinnedChange,
  onSessionChange,
  onModeChange,
  onFullscreenChange,
}: WebsiteNodeProps): JSX.Element {
  const { t } = useTranslation()
  const presentationHidden = useWindowPresentationHidden()
  const viewportRef = useRef<HTMLDivElement | null>(null)
  // The body owns bitmap updates; a fresh snapshot does not change window chrome.
  const runtime = useWebsiteWindowStore(
    useShallow(state => {
      const nodeRuntime = state.runtimeByNodeId[nodeId]
      return nodeRuntime ? { ...nodeRuntime, snapshotDataUrl: null } : null
    }),
  )
  const lifecycle = runtime?.lifecycle ?? 'cold'
  const isOccluded = runtime?.isOccluded === true
  const nativeApiAvailable = typeof window.opencoveApi?.websiteWindow?.activate === 'function'
  const effectiveBrowserMode = nativeApiAvailable ? browserDefaultMode : browserMode
  const hasPageUrl = url.trim().length > 0
  const nativeRuntimeAvailable = effectiveBrowserMode === 'native' && nativeApiAvailable
  const nativeViewEnabled = nativeRuntimeAvailable && hasPageUrl
  const { activate, isCanvasZoomFrozen } = useWebsiteNodeNativeView({
    nodeId,
    desiredUrl: url,
    pinned,
    sessionMode,
    profileId,
    enabled: nativeRuntimeAvailable,
    lifecycle,
    isOccluded,
    viewportRef,
    presentationHidden,
    cardsEnabled,
  })
  const { getMaxNodeSize, toggleFullscreen } = useWebsiteNodeFrameConstraints({
    viewportRef,
    position,
    width,
    height,
    isFullscreen,
    previousFrame,
    onResize,
    onFullscreenChange,
  })

  const { draftFrame, handleResizePointerDown } = useNodeFrameResize({
    position,
    width,
    height,
    minSize: resolveCanonicalNodeMinSize('website'),
    getMaxSize: isFullscreen ? undefined : getMaxNodeSize,
    onResize,
  })

  const renderedFrame = draftFrame ?? {
    position,
    size: { width, height },
  }

  const style = useMemo(
    () => ({
      width: renderedFrame.size.width,
      height: renderedFrame.size.height,
      transform:
        renderedFrame.position.x !== position.x || renderedFrame.position.y !== position.y
          ? `translate(${renderedFrame.position.x - position.x}px, ${renderedFrame.position.y - position.y}px)`
          : undefined,
    }),
    [
      position.x,
      position.y,
      renderedFrame.position.x,
      renderedFrame.position.y,
      renderedFrame.size.height,
      renderedFrame.size.width,
    ],
  )

  const [draftUrl, setDraftUrl] = useState(url)
  const [findRequestId, setFindRequestId] = useState(0)
  useEffect(() => {
    setDraftUrl(url)
  }, [url])

  const [draftProfileId, setDraftProfileId] = useState(profileId ?? '')
  useEffect(() => {
    setDraftProfileId(profileId ?? '')
  }, [profileId, sessionMode])

  const canGoBack = runtime?.canGoBack === true
  const canGoForward = runtime?.canGoForward === true
  const isLoading = runtime?.isLoading === true
  const currentUrl = hasPageUrl ? (runtime?.url ?? url) : ''
  const effectiveFindRequestId = Math.max(findRequestId, runtime?.findRequestId ?? 0)

  useEffect(() => {
    if (nativeViewEnabled) {
      return
    }

    void window.opencoveApi?.websiteWindow?.close?.({ nodeId }).catch(() => undefined)
  }, [nativeViewEnabled, nodeId])

  const { noteRequestedUrl, noteAppliedPinned, noteAppliedSession } = useWebsiteNodeLiveSync({
    nodeId,
    url,
    liveUrl: runtime?.url ?? null,
    isLoading,
    pinned,
    sessionMode,
    profileId,
    onUrlCommit,
  })

  const navigateTo = useCallback(
    (nextUrl: string) => {
      noteRequestedUrl(nextUrl)
      onUrlCommit(nextUrl)
      if (nativeRuntimeAvailable && nextUrl.trim().length > 0) {
        activate(nextUrl)
      }
    },
    [activate, nativeRuntimeAvailable, noteRequestedUrl, onUrlCommit],
  )

  const commitUrl = useCallback(() => {
    const nextUrl = resolveBrowserNavigationTarget(draftUrl, browserSearchEngine)
    if (nextUrl === null) {
      return
    }

    navigateTo(nextUrl)
  }, [browserSearchEngine, draftUrl, navigateTo])

  const togglePinned = useCallback(() => {
    const nextPinned = pinned !== true
    noteAppliedPinned(nextPinned)
    onPinnedChange(nextPinned)
    void window.opencoveApi?.websiteWindow
      ?.setPinned?.({ nodeId, pinned: nextPinned })
      .catch(() => undefined)
  }, [nodeId, noteAppliedPinned, onPinnedChange, pinned])

  const handleSessionChange = useCallback(
    (nextMode: WebsiteWindowSessionMode, nextProfileId: string | null) => {
      noteAppliedSession(nextMode, nextProfileId)
      onSessionChange(nextMode, nextProfileId)
      void window.opencoveApi?.websiteWindow
        ?.setSession?.({
          nodeId,
          sessionMode: nextMode,
          profileId: nextProfileId,
        })
        .catch(() => undefined)
    },
    [nodeId, noteAppliedSession, onSessionChange],
  )

  const commitProfileId = useCallback(() => {
    const next = draftProfileId.trim()
    handleSessionChange('profile', next.length > 0 ? next : null)
  }, [draftProfileId, handleSessionChange])

  const displayTitle = runtime?.title?.trim().length ? runtime.title : title

  return (
    <div
      className="website-node nowheel"
      data-cove-part="window"
      data-cove-kind="website"
      style={style}
      onKeyDownCapture={event => {
        const isFindShortcut =
          (event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'f'
        if (!isFindShortcut || effectiveBrowserMode !== 'native' || !nativeApiAvailable) {
          return
        }

        event.preventDefault()
        event.stopPropagation()
        setFindRequestId(value => value + 1)
      }}
      onClickCapture={event => {
        if (event.button !== 0 || !(event.target instanceof Element)) {
          return
        }

        if (event.target.closest('.nodrag')) {
          return
        }

        event.stopPropagation()
        onInteractionStart?.({
          normalizeViewport: !isWindowHeader(event.target),
          shiftKey: event.shiftKey,
        })
        if (nativeViewEnabled) {
          activate(url)
        }
      }}
    >
      <div className="website-node__surface">
        <WindowHeader
          className="website-node__header"
          kind="media"
          commitProbeState={{ ...runtime, isCanvasZoomFrozen, presentationHidden, draftUrl }}
          labelColor={labelColor}
          icon={<NodeKindIcon kind="website" />}
          title={
            <span className="website-node__title" data-cove-part="window-title">
              {displayTitle}
            </span>
          }
          status={
            lifecycle === 'cold' ? (
              <span className="website-node__status">{t('websiteNode.asleep')}</span>
            ) : null
          }
          actions={
            <>
              <IconButton
                size="xs"
                label={pinned ? t('websiteNode.unpin') : t('websiteNode.pin')}
                onClick={event => {
                  event.stopPropagation()
                  togglePinned()
                }}
              >
                {pinned ? <PinOffIcon /> : <PinIcon />}
              </IconButton>
              <IconButton
                size="xs"
                label={
                  isFullscreen ? t('websiteNode.exitFullscreen') : t('websiteNode.enterFullscreen')
                }
                onClick={event => {
                  event.stopPropagation()
                  toggleFullscreen()
                }}
              >
                {isFullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
              </IconButton>
            </>
          }
          close={{ label: t('websiteNode.close'), className: 'website-node__close', onClose }}
        />

        <WebsiteNodeBrowserTools
          nodeId={nodeId}
          url={url}
          currentUrl={currentUrl}
          title={displayTitle}
          faviconUrl={runtime?.faviconUrl ?? null}
          sessionMode={sessionMode}
          profileId={profileId}
          browserMode={effectiveBrowserMode}
          nativeApiAvailable={nativeApiAvailable}
          findResult={runtime?.findResult ?? null}
          findRequestId={effectiveFindRequestId}
          downloads={runtime?.downloads ?? []}
          permissionRequests={runtime?.permissionRequests ?? []}
          onNavigate={navigateTo}
          onInteractionStart={() => {
            onInteractionStart?.({ normalizeViewport: false, selectNode: false })
          }}
          leading={
            <>
              <button
                type="button"
                className="website-node__tool-button"
                onClick={event => {
                  event.stopPropagation()
                  void window.opencoveApi?.websiteWindow
                    ?.goBack?.({ nodeId })
                    .catch(() => undefined)
                }}
                disabled={!canGoBack}
                aria-label={t('websiteNode.back')}
                title={t('websiteNode.back')}
              >
                <ArrowLeftIcon />
              </button>

              <button
                type="button"
                className="website-node__tool-button"
                onClick={event => {
                  event.stopPropagation()
                  void window.opencoveApi?.websiteWindow
                    ?.goForward?.({ nodeId })
                    .catch(() => undefined)
                }}
                disabled={!canGoForward}
                aria-label={t('websiteNode.forward')}
                title={t('websiteNode.forward')}
              >
                <ArrowRightIcon />
              </button>

              <button
                type="button"
                className="website-node__tool-button"
                onClick={event => {
                  event.stopPropagation()
                  const api = window.opencoveApi?.websiteWindow
                  if (isLoading) {
                    void api?.stop?.({ nodeId }).catch(() => undefined)
                    return
                  }

                  void api?.reload?.({ nodeId }).catch(() => undefined)
                }}
                aria-label={isLoading ? t('websiteNode.stop') : t('websiteNode.reload')}
                title={isLoading ? t('websiteNode.stop') : t('websiteNode.reload')}
              >
                {isLoading ? <StopIcon /> : <RefreshIcon />}
              </button>
              <form
                className="website-node__address nodrag"
                onSubmit={event => {
                  event.preventDefault()
                  event.stopPropagation()
                  commitUrl()
                }}
              >
                <NodeKindIcon kind="website" className="website-node__address-icon" />
                <input
                  className="website-node__address-input"
                  value={draftUrl}
                  onChange={event => {
                    setDraftUrl(event.target.value)
                  }}
                  placeholder={t('websiteNode.urlPlaceholder')}
                  aria-label={t('websiteNode.urlPlaceholder')}
                  onFocus={() => {
                    onInteractionStart?.({ normalizeViewport: false, selectNode: false })
                  }}
                />
                {isLoading ? <PixelSpinner className="website-node__spinner" /> : null}
              </form>
            </>
          }
          trailing={
            <>
              <select
                className="website-node__session nodrag"
                value={sessionMode}
                aria-label={t('websiteNode.sessionMode')}
                title={t('websiteNode.sessionMode')}
                onChange={event => {
                  const nextMode = event.target.value as WebsiteWindowSessionMode
                  handleSessionChange(nextMode, nextMode === 'profile' ? profileId : null)
                }}
              >
                <option value="shared">{t('websiteNode.sessionShared')}</option>
                <option value="incognito">{t('websiteNode.sessionIncognito')}</option>
                <option value="profile">{t('websiteNode.sessionProfile')}</option>
              </select>

              {sessionMode === 'profile' ? (
                <input
                  className="website-node__profile nodrag"
                  value={draftProfileId}
                  placeholder={t('websiteNode.profilePlaceholder')}
                  aria-label={t('websiteNode.profilePlaceholder')}
                  onChange={event => {
                    setDraftProfileId(event.target.value)
                  }}
                  onKeyDown={event => {
                    if (event.key !== 'Enter') {
                      return
                    }

                    event.preventDefault()
                    event.stopPropagation()
                    commitProfileId()
                  }}
                  onBlur={() => {
                    commitProfileId()
                  }}
                  onFocus={() => {
                    onInteractionStart?.({ normalizeViewport: false, selectNode: false })
                  }}
                />
              ) : null}
            </>
          }
        />

        <WebsiteNodeBody
          nodeId={nodeId}
          isLoading={isLoading}
          viewportRef={viewportRef}
          displayTitle={displayTitle}
          url={url}
          browserMode={browserMode}
          effectiveBrowserMode={effectiveBrowserMode}
          nativeApiAvailable={nativeApiAvailable}
          nativeViewEnabled={nativeViewEnabled}
          hasPageUrl={hasPageUrl}
          lifecycle={lifecycle}
          isCanvasZoomFrozen={isCanvasZoomFrozen}
          isOccluded={isOccluded}
          sessionMode={sessionMode}
          profileId={profileId}
          browserSearchEngine={browserSearchEngine}
          onOpenAsIframe={() => onModeChange('iframe')}
          onNavigateFromHome={navigateTo}
          onInteractionStart={() => {
            onInteractionStart?.({ normalizeViewport: false, selectNode: false })
          }}
        />
      </div>

      <NodeResizeHandles
        classNamePrefix="website-node"
        testIdPrefix="website-resizer"
        handleResizePointerDown={handleResizePointerDown}
      />
    </div>
  )
}
