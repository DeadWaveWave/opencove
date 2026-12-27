import type { TaskTitlePort } from '../../application/ports'
import { suggestTaskTitle } from './TaskTitleGenerator'

export function createTaskTitlePort(): TaskTitlePort {
  return {
    suggestTitle: async input => await suggestTaskTitle(input),
  }
}
