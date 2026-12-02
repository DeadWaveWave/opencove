import { dirname, resolve } from 'node:path'
import ts from 'typescript6'

// Shared by the type-aware rules: one TypeScript program over the files a rule scopes, built from
// a tsconfig's compiler options. Rules only query the checker; no diagnostics are requested.
function readCompilerOptions(root, tsconfig) {
  const configPath = resolve(root, tsconfig)
  const parsed = ts.getParsedCommandLineOfConfigFile(
    configPath,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: diagnostic => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      },
    },
  )
  if (!parsed) {
    throw new Error(`Cannot read ${tsconfig}.`)
  }
  return {
    ...parsed.options,
    composite: false,
    incremental: false,
    declaration: false,
    declarationMap: false,
    tsBuildInfoFile: undefined,
    outDir: undefined,
    noEmit: true,
    skipLibCheck: true,
    configFilePath: configPath,
  }
}

export function createTypeProgram({ root, tsconfig, rootNames }) {
  const options = readCompilerOptions(root, tsconfig)
  const host = ts.createCompilerHost(options, true)
  const program = ts.createProgram({ rootNames, options, host })
  return { ts, program, checker: program.getTypeChecker(), root: resolve(root), dirname }
}

// A global type by name ("Element"), found through the scope of a source file.
export function resolveGlobalType(checker, sourceFile, name) {
  const symbol = checker
    .getSymbolsInScope(sourceFile, ts.SymbolFlags.Type)
    .find(candidate => candidate.name === name)
  return symbol ? checker.getDeclaredTypeOfSymbol(symbol) : undefined
}
