import { expect } from 'vitest'
import { commandWords, globals, parseCommand } from '../../../src/app/cli/core/args'
import { resolveCommandPath } from '../../../src/app/cli/core/commandResolution'
import { validateRenderOptions } from '../../../src/app/cli/core/render'
import { commands } from '../../../src/app/cli/commands'
import type { CliIo } from '../../../src/app/cli/core/io'
import { CliError } from '../../../src/app/cli/core/errors'
import { posixWords } from './nextRunsAsTyped.helpers'

const specs = { ...globals, ...Object.assign({}, ...commands.map(c => c.options)) }
const io = { env: {}, stdout: { write() {} }, stderr: { write() {} } } as unknown as CliIo

/**
 * A corrected next runs as written: split as sh splits it (every quoting `commandLine` produces),
 * parsing it (nothing runs, nothing is sent) raises no usage error, and its --fields are fields
 * of that command.
 */
export async function expectNextParses(next: readonly string[] | undefined) {
  expect(next?.length, 'a corrected next').toBeTruthy()
  for (const line of next ?? []) {
    const argv = posixWords(line).slice(1)
    const command = resolveCommandPath(commands, commandWords(argv, specs))
    expect(command, line).toBeDefined()
    let refusal: string | undefined
    try {
      const args = await parseCommand(argv, command!, io)
      if (command!.render && !command!.rawQueryFields) {
        validateRenderOptions(args.options, command!.selectRender?.(args) ?? command!.render, argv)
      }
    } catch (error) {
      if (!(error instanceof CliError) || error.exitCode === 2) {
        refusal = error instanceof Error ? error.message : String(error)
      }
    }
    expect(refusal, line).toBeUndefined()
  }
}
