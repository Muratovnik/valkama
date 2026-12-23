/**
 * The rules whose verdict on a file depends on other files, and the two halves of the
 * configuration they divide.
 *
 * ESLint's cache keeps a verdict while the file itself is unchanged, so it would go on passing a
 * module after an edit elsewhere closed an import cycle through it. The cached run of
 * `npm run lint:js` therefore judges the tree twice: `eslint.own-file.config.ts` with the cache,
 * without these rules, and `eslint.cross-file.config.ts` with these rules alone, never cached.
 * A run without the cache reads `eslint.config.ts`, which holds both.
 *
 * A rule belongs here when it opens or resolves another source file. A rule that reads only
 * `package.json` does not: the cache's name covers that file (`tests/eslintCache.ts`).
 */

/** @import { Linter } from 'eslint' */

export const CROSS_FILE_RULES = [
  'import-x/no-duplicates', // Two specifiers are one module when they resolve to one file.
  'import-x/no-restricted-paths',
  'layers/runtime-cycle',
]

/**
 * The configuration with only the rules `kept` takes. A block without rules, such as a list of
 * ignored files, stays as it is.
 *
 * @param {readonly Linter.Config[]} config
 * @param {(rule: string) => boolean} kept
 * @returns {Linter.Config[]}
 */
const keepRules = (config, kept) =>
  config.map((block) =>
    block.rules
      ? {
          ...block,
          rules: Object.fromEntries(Object.entries(block.rules).filter(([rule]) => kept(rule))),
        }
      : block,
  )

/** @param {readonly Linter.Config[]} config */
export const ownFileRules = (config) =>
  keepRules(config, (rule) => !CROSS_FILE_RULES.includes(rule))

/** @param {readonly Linter.Config[]} config */
export const crossFileRules = (config) => [
  ...keepRules(config, (rule) => CROSS_FILE_RULES.includes(rule)),
  // Every disable comment for a rule of the other half would read as unused here.
  { linterOptions: { reportUnusedDisableDirectives: 'off' } },
]
