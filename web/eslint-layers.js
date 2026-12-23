/**
 * The Feature-Sliced import rules, as configuration of `eslint-plugin-import-x`.
 *
 * Two rules, and each answers a way the previous flat layout decayed. Downward only: a shared
 * primitive that imports a page has quietly become part of that page. No siblings: two widgets
 * that import each other are one widget filed under two names, and neither can be moved or
 * deleted alone. Plus the runtime cycle check, which is what is left once downward-only imports
 * make a cross-layer cycle impossible: two `shared` segments, or two files of one slice, that
 * import each other.
 *
 * The UI-system guard held these with its own syntax walk, its own `@/` resolution and its own
 * cycle search, and each of its five fixes was something a resolver does: an extensionless
 * specifier, a directory index, a comment that looked like an import. Here the resolver is
 * import-x's own (unrs-resolver, with the `@/` alias), and the rules are `no-restricted-paths` and
 * `no-cycle`.
 *
 * It sits beside `eslint.config.ts` for the reason `eslint-restricted-syntax.js` does, and takes
 * the source root as an argument so a test can hand it a fixture tree.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import importX, { createNodeResolver } from 'eslint-plugin-import-x'
import ts from 'typescript-eslint'

import { CROSS_FILE_RULES } from './eslint-cross-file.js'

/** The layers from the top down. */
const LAYERS = ['app', 'pages', 'widgets', 'features', 'entities', 'shared']

/** Layers whose folders are slices; `shared` is segments and has none. */
const SLICED = new Set(['pages', 'widgets', 'features', 'entities'])

const entriesOf = (directory) => {
  try {
    return readdirSync(directory)
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return []
  }
}

/** Every zone a file of `src` may not import from, each with what it says. */
function zones(src) {
  const found = []
  for (const [rank, layer] of LAYERS.entries()) {
    for (const above of LAYERS.slice(0, rank))
      found.push({
        target: join(src, layer),
        from: join(src, above),
        message: `${layer}/ must not import ${above}/, which is above it.`,
      })
    if (!SLICED.has(layer)) continue
    // A slice is read from the tree each run, so a new one is held from its first file.
    for (const slice of entriesOf(join(src, layer)))
      found.push({
        target: join(src, layer, slice),
        from: join(src, layer),
        except: [`./${slice}`],
        message: `${layer} slice ${slice} must not import a sibling slice.`,
      })
  }
  return found
}

/**
 * What a dynamic import or a type may name, so the two rules above can read it.
 *
 * `no-restricted-paths` and `no-cycle` read a specifier only where it is a plain string: an
 * `import()` given a template literal and a type named through `import('…')` pass both unseen.
 * Neither form is in the tree, so writing every specifier plainly costs nothing and closes both.
 * A relative specifier is refused here too: cross-file imports name the `@/` alias.
 */
export const importSyntax = [
  {
    selector: 'ImportExpression > TemplateLiteral.source',
    message:
      'Write the path of a dynamic import as a plain string, so the layer rules can read it.',
  },
  {
    selector: 'TSImportType',
    message: 'Name a type with `import type`, so the layer rules can read where it comes from.',
  },
  {
    selector:
      ':matches(ImportDeclaration, ExportNamedDeclaration, ExportAllDeclaration, ImportExpression) > Literal.source[value=/^\\.\\.?\\//]',
    message: 'Use @/ for a cross-file import.',
  },
]

// import-x 4.18 skips an erased import on entry to a cycle but follows an erased
// re-export there. Keep its graph traversal and skip those two entry points too.
const cycle = importX.rules['no-cycle']
const runtime = (visit) => (node) => {
  if (node.exportKind !== 'type') visit(node)
}
const runtimeCycle = {
  ...cycle,
  create(context) {
    const visitors = cycle.create(context)
    return {
      ...visitors,
      ExportNamedDeclaration: runtime(visitors.ExportNamedDeclaration),
      ExportAllDeclaration: runtime(visitors.ExportAllDeclaration),
    }
  },
}

// Vite's ?worker and other loader suffixes name the same source file. Keeping
// a query in the resolved path prevents no-cycle from reading that module.
function sourceResolver(src) {
  const resolver = createNodeResolver({
    alias: { '@': [src] },
    extensions: ['.ts', '.vue', '.js', '.mjs', '.json'],
  })
  return {
    ...resolver,
    resolve(specifier, file) {
      const local = specifier.startsWith('@/') || specifier.startsWith('.')
      return resolver.resolve(local ? specifier.split(/[?#]/u, 1)[0] : specifier, file)
    },
  }
}

/** The settings and rules for the files under `src`, given its absolute path. */
export function layerRules(src) {
  return {
    // The cycle rule parses each module a file imports with the options of the file being
    // linted. A component's script is TypeScript, so a module that imports a component has to
    // hand `vue-eslint-parser` the TypeScript parser too, or the component reads as no module.
    languageOptions: { parserOptions: { parser: ts.parser } },
    settings: {
      'import-x/resolver-next': [sourceResolver(src)],
      'import-x/extensions': ['.ts', '.vue', '.js', '.mjs'],
      'import-x/parsers': {
        'vue-eslint-parser': ['.vue'],
        '@typescript-eslint/parser': ['.ts'],
      },
    },
    rules: {
      'import-x/no-restricted-paths': ['error', { zones: zones(src) }],
      // A lazy import cannot close a static initialization cycle; a type-only one is erased.
      'layers/runtime-cycle': [
        'error',
        { ignoreExternal: true, allowUnsafeDynamicCyclicDependency: true },
      ],
    },
  }
}

/** The block for the product's own `src`, beside this file, and what holds every file to it. */
export const productLayers = [
  {
    files: ['src/**/*.{ts,vue}'],
    plugins: { layers: { rules: { 'runtime-cycle': runtimeCycle } } },
    ...layerRules(join(import.meta.dirname, 'src')),
  },
  {
    // The cached run of ESLint judges these rules in a pass of their own, so its other pass would
    // report a comment that disables one as unused. No file needs such a comment today.
    rules: {
      '@eslint-community/eslint-comments/no-restricted-disable': ['error', ...CROSS_FILE_RULES],
    },
  },
]
