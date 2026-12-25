import { useState, type JSX } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import {
  hasMarkdownSyntax,
  toggleMarkdownTask,
} from '@/contexts/workspace/presentation/renderer/components/NoteNode.markdown'
import { NoteNodeBody } from '@/contexts/workspace/presentation/renderer/components/NoteNodeBody'

function Note({
  initial,
  onText,
}: {
  initial: string
  onText?: (text: string) => void
}): JSX.Element {
  const [text, setText] = useState(initial)
  return (
    <NoteNodeBody
      text={text}
      onTextChange={next => {
        setText(next)
        onText?.(next)
      }}
    />
  )
}

describe('NoteNodeBody', () => {
  it('reads as Markdown until you write in it, with the editor mounted all along', () => {
    render(<Note initial={'# Plan\n\n- **first**\n- second'} />)
    const editor = screen.getByTestId('note-node-textarea')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Plan')
    expect(screen.getAllByRole('listitem')).toHaveLength(2)

    fireEvent.focus(editor)
    expect(screen.queryByTestId('note-node-preview')).toBeNull()
    expect(screen.getByTestId('note-node-textarea')).toBe(editor)
    fireEvent.change(editor, { target: { value: '## Later' } })

    fireEvent.blur(editor)
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Later')
    expect(screen.getByTestId('note-node-textarea')).toBe(editor)
  })

  it('leaves plain words in the editor', () => {
    render(<Note initial="Call Lin about the release" />)
    expect(screen.queryByTestId('note-node-preview')).toBeNull()
    expect(screen.getByTestId('note-node-textarea')).toHaveValue('Call Lin about the release')
  })

  it('ticks a task where it stands', () => {
    const onText = vi.fn()
    render(<Note initial={'- [ ] one\n- [ ] two'} onText={onText} />)
    const box = screen.getByRole('checkbox', { name: 'two' })
    fireEvent.click(box)
    expect(onText).toHaveBeenLastCalledWith('- [ ] one\n- [x] two')
    expect(box).toBeChecked()
    expect(box).toBeInTheDocument()
  })

  it('goes on counting where a list goes on after a paragraph', () => {
    render(<Note initial={'1. one\n\nThen:\n\n2. two\n3. three'} />)
    const [first, second] = screen.getAllByRole('list')
    expect(first).toHaveStyle({ counterReset: 'note-item 0' })
    expect(second).toHaveAttribute('start', '2')
    expect(second).toHaveStyle({ counterReset: 'note-item 1' })
  })

  it('opens links outside', () => {
    render(<Note initial="[docs](https://example.com)" />)
    expect(screen.getByRole('link', { name: 'docs' })).toHaveAttribute('target', '_blank')
  })

  it('names an image, by its address when it has no name', () => {
    render(<Note initial={'![plan](https://a.test/1.png) and ![](https://a.test/2.png)'} />)
    expect(screen.getByTestId('note-node-preview')).toHaveTextContent(
      'plan and https://a.test/2.png',
    )
  })

  it('shows tags as the words they are, with what stands between them', () => {
    render(
      <Note initial={'# Prompt\n\n<task>\nFix the **login** of <user>.\n</task>\n\n<b>raw</b>'} />,
    )
    const preview = screen.getByTestId('note-node-preview')
    expect(preview.textContent).toContain('<task>\nFix the login of <user>.\n</task>')
    expect(preview.textContent).toContain('<b>raw</b>')
    expect(preview.querySelector('b, task, user')).toBeNull()
  })
})

describe('note Markdown', () => {
  it.each([
    ['# Title', true],
    ['1. first', true],
    ['> quote', true],
    ['a `code` word', true],
    ['see https://example.com', true],
    ['| a | b |', true],
    ['2 * 3 * 4', false],
    ['snake_case_name', false],
    ['first line\nsecond line', false],
  ])('%s → %s', (text, expected) => {
    expect(hasMarkdownSyntax(text)).toBe(expected)
  })

  it('toggles both ways', () => {
    expect(toggleMarkdownTask('x\n- [X] done', 2)).toBe('x\n- [ ] done')
  })
})
