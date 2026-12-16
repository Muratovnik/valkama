/**
 * ESLint as `npm run lint` runs it, over a fixture tree of `src` files rather than the product.
 *
 * The configuration is `eslint.config.ts` itself. Its blocks name `src/**` relative to where
 * ESLint runs, so run in a fixture root they hold that root's files; the one block bound to the
 * product's own folder is the layer rules', which take the source root as an argument, so it is
 * built again for the fixture's and put last, where it wins.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'

import { ESLint } from 'eslint'
import type { Linter } from 'eslint'

import { layerRules } from '../../eslint-layers.js'

// Loaded as ESLint loads it, at run time: the config is not part of the type-checked program.
const configFile = new URL('../../eslint.config.ts', import.meta.url).href
const { default: config } = (await import(/* @vite-ignore */ configFile)) as {
  default: Linter.Config[]
}

/** One report: the file under `src`, the rule, and what it says. */
export interface Finding {
  file: string
  message: string
  rule: string | null
}

/** Lint one tree of `src` files, given by their paths under `src`, and remove it again. */
export async function lintTree(files: Record<string, string>): Promise<Finding[]> {
  const root = mkdtempSync(join(tmpdir(), 'valkama-lint-tree-'))
  try {
    for (const [file, source] of Object.entries(files)) {
      const target = join(root, 'src', file)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, source, 'utf8')
    }
    const layers = layerRules(join(root, 'src'))
    const eslint = new ESLint({
      cwd: root,
      overrideConfigFile: true,
      overrideConfig: [...config, { files: ['src/**/*.{ts,vue}'], ...layers }],
    })
    const results = await eslint.lintFiles(['src'])
    return results.flatMap((result) =>
      result.messages.map((message) => ({
        file: relative(join(root, 'src'), result.filePath).split(sep).join('/'),
        message: message.message,
        rule: message.ruleId,
      })),
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

/** Every tree linted at once, each by its name. */
export async function lintTrees<Name extends string>(
  trees: Record<Name, Record<string, string>>,
): Promise<Record<Name, Finding[]>> {
  const names = Object.keys(trees) as Name[]
  const found = await Promise.all(names.map((name) => lintTree(trees[name])))
  return Object.fromEntries(names.map((name, index) => [name, found[index]])) as Record<
    Name,
    Finding[]
  >
}
