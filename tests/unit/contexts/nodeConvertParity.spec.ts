// @vitest-environment node
import { expect, it } from 'vitest'
import type { Node } from '@xyflow/react'
import { noteToTaskConversionForTests } from '../../../src/contexts/workspace/presentation/renderer/components/workspaceCanvas/hooks/useNoteToTaskConversion'
import type { TerminalNodeData } from '../../../src/contexts/workspace/presentation/renderer/types'
import { noteToTaskNode } from '../../../src/contexts/workspace/application/nodeControl/nodeConvert'
import { concurrentNote } from './nodeControlNear.helpers'

const NOW = '2026-01-02T03:04:05.000Z'
const SIZE = { width: 460, height: 280 }

/** What the GUI's note-to-task conversion produces for a note with this text. */
function guiConversion(text: string) {
  const { toTaskNode, resolveFallbackTaskTitle } = noteToTaskConversionForTests
  const requirement = text.trim()
  const node = {
    id: 'note-1',
    type: 'noteNode',
    position: { x: 10, y: 20 },
    data: { kind: 'note', title: 'Idea', note: { text } },
  } as unknown as Node<TerminalNodeData>
  const converted = toTaskNode(
    node,
    requirement,
    resolveFallbackTaskTitle(requirement, 'Task'),
    NOW,
  )
  return {
    id: converted.id,
    position: converted.position,
    title: converted.data.title,
    task: converted.data.task,
  }
}

function workerConversion(text: string) {
  const converted = noteToTaskNode(
    { ...concurrentNote('note-1'), title: 'Idea', position: { x: 10, y: 20 }, task: { text } },
    { now: NOW, size: SIZE },
  )
  return {
    id: converted.id,
    position: converted.position,
    title: converted.title,
    task: converted.task,
  }
}

it.each([
  'Short',
  '  Review the login flow\n\nand   the token refresh  ',
  'Exactly twenty-four chr',
  'Exactly twenty-four char',
  'Exactly twenty-four chars',
  'Ünïcödé text with emoji 🚀 that is long enough',
])('converts %j exactly as the GUI does', text => {
  expect(workerConversion(text)).toEqual(guiConversion(text))
})

it('refuses a blank note, which the GUI also refuses', () => {
  let error: unknown
  try {
    workerConversion(' \n\t ')
  } catch (caught) {
    error = caught
  }
  expect(error).toMatchObject({ code: 'common.invalid_input' })
})
