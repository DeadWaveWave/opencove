import { createContext, memo, useContext, useId, type JSX } from 'react'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { Checkbox } from '@app/renderer/components/ui/Checkbox'
import { toggleMarkdownTask } from './NoteNode.markdown'

interface NoteMarkdownViewProps {
  text: string
  onTextChange: (text: string) => void
}

const NoteContext = createContext<NoteMarkdownViewProps>({ text: '', onTextChange: () => {} })

function ListItem({
  node,
  className,
  children,
}: JSX.IntrinsicElements['li'] & ExtraProps): JSX.Element {
  const id = useId()
  const { text, onTextChange } = useContext(NoteContext)
  const start = node?.position?.start.offset
  if (className !== 'task-list-item' || start === undefined) {
    return <li className={className}>{children}</li>
  }
  return (
    <li id={id} className={className}>
      <Checkbox
        className="note-node__checkbox"
        aria-labelledby={id}
        checked={/^\S+\s+\[x\]/i.test(text.slice(start))}
        onCheckedChange={() => onTextChange(toggleMarkdownTask(text, start))}
      >
        {null}
      </Checkbox>
      {children}
    </li>
  )
}

const COMPONENTS: Components = {
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  img: ({ alt, src }) => <span>{alt || String(src ?? '')}</span>,
  // CSS draws the numbers and does not see `start`: a list that goes on after a paragraph has one.
  ol: ({ start = 1, children }) => (
    <ol start={start} style={{ counterReset: `note-item ${start - 1}` }}>
      {children}
    </ol>
  ),
  li: ListItem,
  // The list item draws its own checkbox, which can be ticked.
  input: () => null,
  table: ({ children }) => (
    <div className="note-node__table">
      <table>{children}</table>
    </div>
  ),
}

/**
 * A tag is a word like any other, as in a prompt someone keeps here. Read as HTML it would vanish,
 * and with it the text up to the next empty line.
 */
function remarkTagsAsText(this: { data: () => object }): void {
  const data = this.data() as { micromarkExtensions?: unknown[] }
  data.micromarkExtensions ??= []
  data.micromarkExtensions.push({ disable: { null: ['htmlFlow', 'htmlText'] } })
}

const REMARK_PLUGINS = [remarkGfm, remarkTagsAsText]

/** A note as it reads. The editor lies invisibly over it, so only links and checkboxes react here. */
export const NoteMarkdownView = memo(function NoteMarkdownView(
  props: NoteMarkdownViewProps,
): JSX.Element {
  return (
    <div className="note-node__preview" data-testid="note-node-preview">
      <NoteContext.Provider value={props}>
        <Markdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
          {props.text}
        </Markdown>
      </NoteContext.Provider>
    </div>
  )
})
