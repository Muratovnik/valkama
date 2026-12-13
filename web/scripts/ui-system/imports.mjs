/**
 * The two Feature-Sliced rules: a file imports only from a layer below its own,
 * and a slice never imports a sibling slice. Plus the runtime cycle check, which
 * is what is left once downward-only imports make a cross-layer cycle impossible.
 *
 * Both use the TypeScript syntax tree. A quoted example, a comment and template
 * text are not module dependencies.
 */

import { posix } from 'node:path'

import ts from 'typescript'
import { parse } from 'vue/compiler-sfc'

const LAYERS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared']

/** Layers whose folders are slices; `shared` is segments and has none. */
const SLICED = new Set(['pages', 'widgets', 'features', 'entities'])

/**
 * Imports run one way, and a slice never reaches sideways.
 *
 * Two rules, and each answers a way the previous flat layout decayed. Downward
 * only: a shared primitive that imports a page has quietly become part of that
 * page. No siblings: two widgets that import each other are one widget that has
 * been filed under two names, and neither can be moved or deleted alone.
 */
export function scanImportDirection(sources) {
  const violations = []
  for (const entry of sources) {
    const { file } = entry
    const [layer, slice] = file.split('/')
    const rank = LAYERS.indexOf(layer)
    if (rank === -1) continue
    for (const { target, relative } of importsOf(entry)) {
      const [targetLayer, targetSlice] = target.split('/')
      const targetRank = LAYERS.indexOf(targetLayer)
      if (targetRank === -1) continue
      if (targetRank < rank) {
        violations.push(`${file}: ${layer}/ must not import ${targetLayer}/, which is above it`)
      } else if (targetRank === rank && SLICED.has(layer) && targetSlice !== slice) {
        violations.push(
          `${file}: ${layer} slice ${slice} must not import sibling slice ${targetSlice}`,
        )
      } else if (relative) {
        violations.push(`${file}: use @/ for the import of ${target}`)
      }
    }
  }
  return violations
}

/**
 * Resolve one `@/` specifier to a collected file.
 *
 * Most imports here name the extension, but the alias also accepts the
 * extensionless and directory-index forms, and a cycle that hides behind one of
 * those is still a cycle.
 */
export function resolveAliasTarget(specifier, known) {
  for (const candidate of [
    specifier,
    `${specifier}.ts`,
    `${specifier}.vue`,
    `${specifier}/index.ts`,
  ]) {
    if (known.has(candidate)) return candidate
  }
  return null
}

/** Both passes read exactly the script blocks. A source may be just a script fragment. */
function scriptBlocks(file, source) {
  if (!file.endsWith('.vue')) return file.endsWith('.ts') ? [{ content: source }] : []
  const { descriptor } = parse(source, { filename: file, sourceMap: false })
  const scripts = [descriptor.script, descriptor.scriptSetup].filter(Boolean)
  return scripts.length || descriptor.template || descriptor.styles.length
    ? scripts
    : [{ content: source }]
}

function localTarget(file, specifier) {
  const [name] = specifier.split(/[?#]/u)
  if (name.startsWith('@/')) return posix.normalize(name.slice(2))
  if (name.startsWith('./') || name.startsWith('../')) return posix.join(posix.dirname(file), name)
  return null
}

/**
 * A lazy import crosses a layer just as a static one does, but cannot by itself
 * close a static initialization cycle. With verbatimModuleSyntax a top-level
 * type-only declaration disappears, while an empty import still runs the module.
 */
function moduleEdge(node) {
  if (ts.isImportDeclaration(node))
    return { specifier: node.moduleSpecifier, runtime: !node.importClause?.isTypeOnly }
  if (ts.isExportDeclaration(node))
    return { specifier: node.moduleSpecifier, runtime: !node.isTypeOnly }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
    return { specifier: node.argument.literal, runtime: false }
  if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
    return { specifier: node.arguments[0], runtime: false }
  return null
}

// The direction and cycle scans receive the same source records. Retain the
// small edge lists for that lifetime, not a second copy of the syntax trees.
const importsBySource = new WeakMap()

function importsOf(entry) {
  const { file, source } = entry
  const cached = importsBySource.get(entry)
  if (cached?.source === source && cached.file === file) return cached.edges
  const edges = []
  function add(specifier, runtime) {
    const target = localTarget(file, specifier)
    if (target !== null) edges.push({ target, runtime, relative: specifier.startsWith('.') })
  }
  function visit(node) {
    const edge = moduleEdge(node)
    if (edge?.specifier && ts.isStringLiteralLike(edge.specifier))
      add(edge.specifier.text, edge.runtime)
    ts.forEachChild(node, visit)
  }
  for (const script of scriptBlocks(file, source)) {
    if (script.src) add(script.src, true)
    visit(
      ts.createSourceFile(file, script.content, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS),
    )
  }
  importsBySource.set(entry, { file, source, edges })
  return edges
}

/**
 * The same cycle reached from two entry points, named once.
 *
 * The separator is NUL because a path cannot contain one, so no two different
 * cycles can produce the same key. It is written as an escape rather than as
 * the character itself: this file held a literal NUL until now, which made git
 * classify the whole guard as binary and skip its line-ending normalization.
 */
function cycleKey(cycle) {
  let start = 0
  for (let index = 1; index < cycle.length; index += 1) {
    if (cycle[index] < cycle[start]) start = index
  }
  return [...cycle.slice(start), ...cycle.slice(0, start)].join('\0')
}

/**
 * Import cycles, which the direction rules cannot see.
 *
 * Downward-only imports make a cycle across layers impossible, so what remains
 * is a cycle inside one layer: two `shared` segments that import each other, or
 * two files of a single slice. Those compile, pass every other check here, and
 * are exactly what makes a file impossible to read, move or delete on its own.
 */
export function scanImportCycles(sources) {
  const known = new Set(sources.map((entry) => entry.file))
  const imports = new Map(
    sources.map((entry) => [
      entry.file,
      importsOf(entry)
        .filter((edge) => edge.runtime)
        .map((edge) => resolveAliasTarget(edge.target, known))
        .filter((target) => target !== null && target !== entry.file),
    ]),
  )
  const violations = []
  const reported = new Set()
  const state = new Map()
  const path = []

  const visit = (file) => {
    state.set(file, 'visiting')
    path.push(file)
    for (const target of imports.get(file) ?? []) {
      if (state.get(target) === 'visiting') {
        const cycle = path.slice(path.indexOf(target))
        const key = cycleKey(cycle)
        if (!reported.has(key)) {
          reported.add(key)
          violations.push(`${cycle[0]}: import cycle ${[...cycle, cycle[0]].join(' -> ')}`)
        }
      } else if (!state.has(target)) {
        visit(target)
      }
    }
    path.pop()
    state.set(file, 'done')
  }

  for (const { file } of sources) if (!state.has(file)) visit(file)
  return violations
}
