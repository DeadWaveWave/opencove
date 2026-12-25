import { useLayoutEffect, useRef, useState, type JSX } from 'react'
import { useTranslation } from '@app/renderer/i18n'
import { hasMarkdownSyntax } from './NoteNode.markdown'
import { NoteMarkdownView } from './NoteMarkdownView'

/**
 * A note reads as rendered Markdown until you work in it. The textarea is always there, laid over
 * the reading view, so a click, Tab or a shortcut starts writing without a mode to enter.
 */
export function NoteNodeBody({
  text,
  onTextChange,
}: {
  text: string
  onTextChange: (text: string) => void
}): JSX.Element {
  const { t } = useTranslation()
  const bodyRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const scrollShareRef = useRef(0)
  const [isEditing, setIsEditing] = useState(false)
  const isPreview = !isEditing && hasMarkdownSyntax(text)

  // The two views have different heights; keep the same part of the note in sight.
  const rememberScroll = (element: HTMLElement | null): void => {
    const range = element ? element.scrollHeight - element.clientHeight : 0
    scrollShareRef.current = element && range > 0 ? element.scrollTop / range : 0
  }
  useLayoutEffect(() => {
    const element = isPreview ? bodyRef.current : textareaRef.current
    if (element && scrollShareRef.current > 0) {
      element.scrollTop = scrollShareRef.current * (element.scrollHeight - element.clientHeight)
    }
  }, [isPreview])

  return (
    <div ref={bodyRef} className="note-node__body nodrag nowheel" data-cove-part="window-body">
      <div className="note-node__sheet" data-cove-note-preview={isPreview || undefined}>
        {isPreview ? <NoteMarkdownView text={text} onTextChange={onTextChange} /> : null}
        <textarea
          ref={textareaRef}
          className="note-node__textarea nodrag nowheel"
          data-testid="note-node-textarea"
          aria-label={t('noteNode.textInputLabel')}
          placeholder={t('noteNode.textPlaceholder')}
          value={text}
          onFocus={() => {
            if (isPreview) {
              rememberScroll(bodyRef.current)
            }
            setIsEditing(true)
          }}
          onBlur={event => {
            rememberScroll(event.currentTarget)
            setIsEditing(false)
          }}
          onPointerDownCapture={event => {
            event.stopPropagation()
          }}
          onPointerDown={event => {
            event.stopPropagation()
          }}
          onClick={event => {
            event.stopPropagation()
          }}
          onChange={event => {
            onTextChange(event.target.value)
          }}
        />
      </div>
    </div>
  )
}
