import { relative } from 'node:path'
import ts from 'typescript6'
import { createTypeProgram, resolveGlobalType } from './type-program.mjs'

const HOOK_NAME = /^use[A-Z0-9]/
const MAX_DEPTH = 5
const TYPE_ARGUMENT_CONTAINERS = new Set([
  'Promise',
  'Map',
  'Set',
  'ReadonlyMap',
  'ReadonlySet',
  'Array',
  'ReadonlyArray',
])
export const STALE_EXCEPTION_ID = 'architecture.canvasHookStaleException'

const REF_EXPECTED =
  'Keep the value with its owner: a canvas store slice (read with useReadCanvas…(), write with its commands), the document, or a private useRef of the one hook that owns it. Only refs to DOM elements may cross a hook or component boundary (#647).'
const SETTER_EXPECTED =
  "Pass a named callback for the change ((value) => void) or a command of the state's owner. A setter lets the receiver rewrite another owner's state from its previous value."

function isReactDeclaration(symbol) {
  return (symbol?.declarations ?? []).some(declaration =>
    /[\\/]@types[\\/]react[\\/]/.test(declaration.getSourceFile().fileName),
  )
}

function isSetStateAction(type) {
  return type.aliasSymbol?.name === 'SetStateAction' && isReactDeclaration(type.aliasSymbol)
}

// Dispatch<SetStateAction<S>>, or any function whose only parameter is a SetStateAction.
function isStateSetter(checker, type, location) {
  if (type.aliasSymbol?.name === 'Dispatch' && isReactDeclaration(type.aliasSymbol)) {
    const [argument] = type.aliasTypeArguments ?? []
    if (argument && isSetStateAction(argument)) {
      return true
    }
  }
  const signatures = type.getCallSignatures()
  return signatures.some(signature => {
    const [only, ...rest] = signature.getParameters()
    return (
      only !== undefined &&
      rest.length === 0 &&
      isSetStateAction(checker.getTypeOfSymbolAtLocation(only, location))
    )
  })
}

// A ref is any object type whose only property is `current` (RefObject, MutableRefObject and a
// structural lookalike are the same type to the checker). Returns the type of `current`.
function refCurrentType(checker, type, location) {
  if (!(type.flags & ts.TypeFlags.Object) || type.getCallSignatures().length > 0) {
    return undefined
  }
  const properties = checker.getPropertiesOfType(type)
  if (properties.length !== 1 || properties[0].name !== 'current') {
    return undefined
  }
  return checker.getTypeOfSymbolAtLocation(properties[0], location)
}

function isAllowedRefTarget(checker, current, allowedTargets) {
  const value = checker.getNonNullableType(current)
  if (value.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.Never)) {
    return false
  }
  return allowedTargets.some(target => checker.isTypeAssignableTo(value, target))
}

function isDeclaredInSource(root, type) {
  const symbol = type.aliasSymbol ?? type.symbol
  return (symbol?.declarations ?? []).some(declaration =>
    relative(root, declaration.getSourceFile().fileName).replaceAll('\\', '/').startsWith('src/'),
  )
}

// Opaque: a named interface or class declared outside `src/` (ReactFlowInstance, DOM types). Every
// other type is walked, including library aliases and mapped types (Record, Partial, Readonly,
// Pick, Omit), which transform a type of ours.
function isOpaqueLibraryType(root, type) {
  const declarations = type.symbol?.declarations ?? []
  return (
    declarations.length > 0 &&
    declarations.every(
      declaration =>
        (ts.isInterfaceDeclaration(declaration) || ts.isClassDeclaration(declaration)) &&
        !relative(root, declaration.getSourceFile().fileName)
          .replaceAll('\\', '/')
          .startsWith('src/'),
    )
  )
}

function typeArgumentsOf(checker, type) {
  if (checker.isTupleType(type) || checker.isArrayType(type)) {
    return checker.getTypeArguments(type)
  }
  const name = type.symbol?.name
  if (name && TYPE_ARGUMENT_CONTAINERS.has(name) && type.flags & ts.TypeFlags.Object) {
    return checker.getTypeArguments(type)
  }
  return undefined
}

function describeStep(checker, type, index) {
  if (checker.isTupleType(type)) {
    return `[${index}]`
  }
  if (checker.isArrayType(type)) {
    return '[]'
  }
  return `<${type.symbol.name}[${index}]>`
}

function libraryTypeArguments(checker, type) {
  if (type.aliasTypeArguments) {
    return type.aliasTypeArguments
  }
  if (type.objectFlags & ts.ObjectFlags.Mapped) {
    // Internal fields of a resolved mapped type: what it maps over and what it copies modifiers from.
    return [type.constraintType, type.modifiersType].filter(Boolean)
  }
  return typeArgumentsOf(checker, type) ?? []
}

// Whether a type is declared in `src/`, is a ref or a setter, or is built from one (union members,
// type arguments, mapped sources).
function involvesSource(context, type, location, depth) {
  const { checker, root } = context
  if (depth > MAX_DEPTH) {
    return false
  }
  if (type.isUnionOrIntersection()) {
    return type.types.some(member => involvesSource(context, member, location, depth))
  }
  if (!(type.flags & ts.TypeFlags.Object)) {
    return false
  }
  if (
    isDeclaredInSource(root, type) ||
    isStateSetter(checker, type, location) ||
    refCurrentType(checker, type, location)
  ) {
    return true
  }
  return libraryTypeArguments(checker, type).some(argument =>
    involvesSource(context, argument, location, depth + 1),
  )
}

function walk(context, type, path, depth, ancestors, location) {
  const { checker, allowedTargets, root, found } = context
  if (depth > MAX_DEPTH || ancestors.includes(type)) {
    return
  }
  // Primitives, literals and enums cannot hold a channel; large literal unions stay cheap.
  if (
    !(
      type.flags &
      (ts.TypeFlags.Object | ts.TypeFlags.UnionOrIntersection | ts.TypeFlags.TypeParameter)
    )
  ) {
    return
  }
  if (type.isUnionOrIntersection()) {
    for (const member of type.types) {
      walk(context, member, path, depth, ancestors, location)
    }
    return
  }
  if (type.flags & ts.TypeFlags.TypeParameter) {
    // A type parameter is what its constraint allows; an unconstrained one is unknown, a leaf.
    const constraint = checker.getBaseConstraintOfType(type)
    if (constraint && constraint !== type) {
      walk(context, constraint, path, depth, ancestors, location)
    }
    return
  }
  if (isStateSetter(checker, type, location)) {
    found.push({ kind: 'setter', path, type })
    return
  }
  const current = refCurrentType(checker, type, location)
  if (current) {
    if (!isAllowedRefTarget(checker, current, allowedTargets)) {
      found.push({ kind: 'ref', path, type })
    }
    return
  }
  if (type.getCallSignatures().length > 0) {
    return
  }
  const nextAncestors = [...ancestors, type]
  const elements = typeArgumentsOf(checker, type)
  if (elements) {
    elements.forEach((element, index) => {
      walk(
        context,
        element,
        `${path}${describeStep(checker, type, index)}`,
        depth + 1,
        nextAncestors,
        location,
      )
    })
    return
  }
  if (!(type.flags & ts.TypeFlags.Object) || isOpaqueLibraryType(root, type)) {
    return
  }
  // A library shape (alias instantiation, mapped type) can only carry a channel of ours through
  // its type arguments: walk it only when one of them involves `src/` or is a ref or a setter.
  if (!isDeclaredInSource(root, type) && !involvesSource(context, type, location, 0)) {
    return
  }
  for (const info of checker.getIndexInfosOfType(type)) {
    walk(
      context,
      info.type,
      `${path}[${checker.typeToString(info.keyType)}]`,
      depth + 1,
      nextAncestors,
      location,
    )
  }
  for (const property of checker.getPropertiesOfType(type)) {
    walk(
      context,
      checker.getTypeOfSymbolAtLocation(property, location),
      `${path}.${property.name}`,
      depth + 1,
      nextAncestors,
      location,
    )
  }
}

function parameterLabel(symbol) {
  return symbol.name.startsWith('__') ? 'params' : symbol.name
}

function collectSubjects(checker, sourceFile) {
  const subjects = new Map()
  const add = (name, node, symbol) => {
    const type = checker.getTypeOfSymbolAtLocation(symbol, node)
    if (type.getCallSignatures().length > 0 && !subjects.has(node)) {
      subjects.set(node, { name, node, type })
    }
  }
  const moduleSymbol = checker.getSymbolAtLocation(sourceFile)
  for (const exported of moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []) {
    const symbol =
      exported.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exported) : exported
    const declaration = symbol.declarations?.find(
      candidate => candidate.getSourceFile() === sourceFile,
    )
    if (declaration && symbol.flags & ts.SymbolFlags.Value) {
      const own = ts.getNameOfDeclaration(declaration)
      const name =
        exported.name !== 'default'
          ? exported.name
          : own && ts.isIdentifier(own)
            ? own.text
            : symbol.name
      add(name, declaration, symbol)
    }
  }
  const visit = node => {
    const named =
      (ts.isFunctionDeclaration(node) && node.name) ||
      (ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer)) &&
        node.name)
    if (named && HOOK_NAME.test(named.text)) {
      const symbol = checker.getSymbolAtLocation(named)
      if (symbol) {
        add(named.text, node, symbol)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sourceFile)
  return [...subjects.values()]
}

function lineOf(sourceFile, node) {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
}

export function canvasHookChannelViolations({ root, config, files, relativeOf }) {
  const rootNames = files
  if (rootNames.length === 0) {
    return []
  }
  const { program, checker } = createTypeProgram({ root, tsconfig: config.tsconfig, rootNames })
  const first = program.getSourceFile(rootNames[0])
  const allowedTargets = (config.allowedRefTargets ?? [])
    .map(name => resolveGlobalType(checker, first, name))
    .filter(Boolean)
  const context = { checker, allowedTargets, root, found: [] }
  const violations = []
  const seen = new Set()
  const used = new Set()
  const exceptions = config.exceptions ?? []

  for (const file of rootNames) {
    const sourceFile = program.getSourceFile(file)
    if (!sourceFile) {
      continue
    }
    const relativePath = relativeOf(file)
    for (const subject of collectSubjects(checker, sourceFile)) {
      for (const signature of subject.type.getCallSignatures()) {
        const declaration = signature.declaration ?? subject.node
        const targets = signature.getParameters().map(parameter => ({
          role: 'parameter',
          label: parameterLabel(parameter),
          type: checker.getTypeOfSymbolAtLocation(parameter, declaration),
          node: parameter.declarations?.[0] ?? declaration,
        }))
        targets.push({
          role: 'return',
          label: 'return',
          type: checker.getReturnTypeOfSignature(signature),
          node: declaration.name ?? subject.node,
        })
        for (const target of targets) {
          context.found = []
          walk(context, target.type, target.label, 0, [], subject.node)
          for (const hit of context.found) {
            const key = `${relativePath}|${subject.name}|${hit.path}`
            if (seen.has(key)) {
              continue
            }
            seen.add(key)
            const exception = exceptions.findIndex(
              entry =>
                entry.file === relativePath &&
                entry.function === subject.name &&
                entry.path === hit.path,
            )
            if (exception >= 0) {
              used.add(exception)
              continue
            }
            const rule = hit.kind === 'ref' ? config.stateRef : config.stateSetter
            const typeText = checker.typeToString(
              hit.type,
              undefined,
              ts.TypeFormatFlags.NoTruncation,
            )
            violations.push({
              ruleId: rule.id,
              severity: rule.severity,
              file: relativePath,
              line: lineOf(target.node.getSourceFile(), target.node),
              message:
                hit.kind === 'ref'
                  ? 'A canvas hook or exported function exchanges a ref that is not a DOM element handle.'
                  : 'A canvas hook or exported function exchanges a React state setter.',
              found: `${subject.name} ${target.role === 'return' ? '' : 'parameter '}${hit.path}: ${typeText}`,
              expected: hit.kind === 'ref' ? REF_EXPECTED : SETTER_EXPECTED,
              doc: config.doc ?? null,
            })
          }
        }
      }
    }
  }
  exceptions.forEach((entry, index) => {
    if (!used.has(index)) {
      violations.push({
        ruleId: STALE_EXCEPTION_ID,
        severity: 'error',
        file: entry.file,
        line: 1,
        message: 'A canvasHookChannels exception matches no finding.',
        found: `${entry.function} ${entry.path}`,
        expected: 'Remove the stale exception from checks.canvasHookChannels.exceptions.',
        doc: config.doc ?? null,
      })
    }
  })
  return violations
}
