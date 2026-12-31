import React from 'react'
import { useStore } from '@xyflow/react'
import { FileTextIcon, ImageIcon } from '@app/renderer/components/ui/pixelIcons'
import { useTranslation } from '@app/renderer/i18n'
import type { DocumentNodeUnsupportedKind } from '../../DocumentNode.shared'
import { loadDocumentNodeContent } from '../../DocumentNode.helpers'
import { createMediaObjectUrl } from '../../DocumentNode.media'
import type { CanvasUiState } from '../../../store/canvasStore.ui'
import { useCanvasUi } from '../../../store/canvasStoreContext'
import { useCanvasCommands } from '../canvasCommands.context'
import { useWorkspaceCanvasSpaceExplorerQuickPreviewDismiss } from '../hooks/useSpaceExplorer.quickPreviewDismiss'
import { toErrorMessage } from '@app/renderer/shell/utils/format'
import { selectViewportTransform } from './WorkspaceSpaceExplorerOverlay.helpers'
import { resolveFilesystemApiForMount } from '../../../utils/mountAwareFilesystemApi'

type QuickPreviewContentState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'text'; content: string }
  | { kind: 'image'; url: string }
  | { kind: 'media'; mediaKind: 'audio' | 'video'; url: string }
  | { kind: 'mediaUnsupported' }
  | { kind: 'unsupported'; unsupportedKind: DocumentNodeUnsupportedKind }

const selectQuickPreview = (ui: CanvasUiState) => ui.quickPreview

/**
 * The preview of the file the explorer points at. It subscribes to the preview itself (the canvas
 * store's `ui` slice, #821 item 4) and runs the listeners that dismiss it, so opening, replacing and
 * dismissing a preview render this leaf and not the canvas around it.
 */
export function WorkspaceSpaceQuickPreview(): React.JSX.Element | null {
  const { t } = useTranslation()
  const preview = useCanvasUi(selectQuickPreview)
  const { explorer } = useCanvasCommands()
  const onOpen = explorer.materializeQuickPreview
  const onDragStart = explorer.beginQuickPreviewDrag
  useWorkspaceCanvasSpaceExplorerQuickPreviewDismiss({
    quickPreview: preview,
    dismissQuickPreview: explorer.dismissQuickPreview,
  })
  const transform = useStore(selectViewportTransform)
  const [contentState, setContentState] = React.useState<QuickPreviewContentState>({
    kind: 'loading',
  })
  const gutterRef = React.useRef<HTMLPreElement | null>(null)

  const pixelRect = React.useMemo(() => {
    if (!preview) {
      return null
    }

    const [translateX, translateY, zoom] = transform
    return {
      left: preview.rect.x * zoom + translateX,
      top: preview.rect.y * zoom + translateY,
      width: preview.rect.width * zoom,
      height: preview.rect.height * zoom,
    }
  }, [preview, transform])

  React.useEffect(() => {
    if (!preview) {
      return
    }

    const filesystemApi = resolveFilesystemApiForMount(preview.mountId)
    if (!filesystemApi) {
      setContentState({
        kind: 'error',
        message: t('documentNode.filesystemUnavailable'),
      })
      return
    }

    let cancelled = false
    let objectUrl: string | null = null

    setContentState({ kind: 'loading' })

    void (async () => {
      try {
        const result = await loadDocumentNodeContent(filesystemApi, preview.uri, {
          notAFile: t('documentNode.notAFile'),
          binaryReadUnavailable: t('documentNode.binaryReadUnavailable'),
        })
        if (cancelled) {
          return
        }

        if (result.kind === 'media') {
          objectUrl = createMediaObjectUrl(result.bytes, result.mimeType)
          if (result.mediaKind === 'image') {
            setContentState({ kind: 'image', url: objectUrl })
            return
          }
          setContentState({
            kind: 'media',
            mediaKind: result.mediaKind,
            url: objectUrl,
          })
          return
        }

        setContentState(result)
      } catch (error) {
        if (cancelled) {
          return
        }

        setContentState({
          kind: 'error',
          message: toErrorMessage(error),
        })
      }
    })()

    return () => {
      cancelled = true
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl)
      }
    }
  }, [preview, t])

  if (!preview || !pixelRect) {
    return null
  }

  const lineNumberText =
    contentState.kind === 'text'
      ? (() => {
          const lineCount = Math.max(1, contentState.content.split('\n').length)
          let buffer = ''
          for (let line = 1; line <= lineCount; line += 1) {
            buffer += line === lineCount ? `${line}` : `${line}\n`
          }
          return buffer
        })()
      : ''

  const content =
    contentState.kind === 'loading' ? (
      <div className="workspace-space-quick-preview__state">{t('common.loading')}</div>
    ) : contentState.kind === 'error' ? (
      <div className="workspace-space-quick-preview__state workspace-space-quick-preview__state--error">
        <div className="workspace-space-quick-preview__state-title">{t('common.error')}</div>
        <div className="workspace-space-quick-preview__state-message">{contentState.message}</div>
      </div>
    ) : contentState.kind === 'mediaUnsupported' ? (
      <div className="workspace-space-quick-preview__state workspace-space-quick-preview__state--warning">
        <div className="workspace-space-quick-preview__state-title">
          {t('documentNode.mediaUnsupportedTitle')}
        </div>
        <div className="workspace-space-quick-preview__state-message">
          {t('documentNode.mediaUnsupportedMessage')}
        </div>
      </div>
    ) : contentState.kind === 'unsupported' ? (
      <div className="workspace-space-quick-preview__state workspace-space-quick-preview__state--warning">
        <div className="workspace-space-quick-preview__state-title">
          {contentState.unsupportedKind === 'imageTooLarge'
            ? t('documentNode.imageTooLargeTitle')
            : contentState.unsupportedKind === 'binary'
              ? t('documentNode.binaryTitle')
              : t('documentNode.tooLargeTitle')}
        </div>
        <div className="workspace-space-quick-preview__state-message">
          {contentState.unsupportedKind === 'imageTooLarge'
            ? t('documentNode.imageTooLargeMessage')
            : contentState.unsupportedKind === 'binary'
              ? t('documentNode.binaryMessage')
              : t('documentNode.tooLargeMessage')}
        </div>
      </div>
    ) : contentState.kind === 'image' ? (
      <div className="workspace-space-quick-preview__image-shell">
        <img
          className="workspace-space-quick-preview__image"
          src={contentState.url}
          alt={preview.title}
          draggable={false}
        />
      </div>
    ) : contentState.kind === 'media' ? (
      <div
        className={`workspace-space-quick-preview__media-shell workspace-space-quick-preview__media-shell--${contentState.mediaKind}`}
      >
        {contentState.mediaKind === 'audio' ? (
          <audio
            className="workspace-space-quick-preview__media workspace-space-quick-preview__media--audio"
            data-testid="workspace-space-quick-preview-audio"
            controls
            preload="metadata"
            src={contentState.url}
            onError={() => {
              setContentState({ kind: 'mediaUnsupported' })
            }}
          />
        ) : (
          <video
            className="workspace-space-quick-preview__media workspace-space-quick-preview__media--video"
            data-testid="workspace-space-quick-preview-video"
            controls
            preload="metadata"
            playsInline
            src={contentState.url}
            onError={() => {
              setContentState({ kind: 'mediaUnsupported' })
            }}
          />
        )}
      </div>
    ) : (
      <div className="workspace-space-quick-preview__text-shell">
        <pre
          ref={gutterRef}
          className="workspace-space-quick-preview__gutter"
          data-testid="workspace-space-quick-preview-gutter"
          aria-hidden="true"
        >
          {lineNumberText}
        </pre>
        <pre
          className="workspace-space-quick-preview__text"
          data-testid="workspace-space-quick-preview-text"
          onScroll={event => {
            const gutter = gutterRef.current
            if (gutter) {
              gutter.scrollTop = event.currentTarget.scrollTop
            }
          }}
        >
          {contentState.content}
        </pre>
      </div>
    )

  return (
    <section
      className="workspace-space-quick-preview"
      data-testid="workspace-space-quick-preview"
      data-preview-kind={preview.kind}
      style={pixelRect}
      onDoubleClick={event => {
        event.stopPropagation()
        onOpen()
      }}
      onPointerDown={event => {
        event.stopPropagation()
      }}
      onClick={event => {
        event.stopPropagation()
      }}
    >
      <header className="workspace-space-quick-preview__header">
        <div
          className="workspace-space-quick-preview__drag-handle"
          onMouseDown={event => {
            onDragStart(event)
          }}
          onClick={event => {
            event.preventDefault()
            event.stopPropagation()
          }}
        >
          {preview.kind === 'image' ? <ImageIcon size={18} /> : <FileTextIcon size={18} />}
          <span>{preview.title}</span>
        </div>
      </header>

      <div className="workspace-space-quick-preview__body">{content}</div>
    </section>
  )
}
