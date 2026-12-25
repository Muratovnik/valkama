/**
 * The UI-system guard: run every rule over the tree and report what it found.
 *
 * The rules themselves live in `ui-system/`, one file per family. This is the
 * entry point the gate calls and the tree walk they all share.
 *
 * A rule that one element, attribute, import or declaration answers belongs to the
 * linter that reads that thing, and is not here: the layers of `src` and the import
 * cycles to `eslint-layers.js`, what only a primitive may write to
 * `eslint-ui-owners.js`, the values a declaration may not carry to
 * `stylelint.config.ts`. What stays is what no linter here can say: a ledger exact
 * in both directions, a register of argued exceptions, an invariant across files,
 * and the words of the interface.
 */

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import { scanScopeEscapes } from './ui-system/boundaries.mjs'
import { scanColumns } from './ui-system/columns.mjs'
import { DETAIL_TOOLTIPS } from './ui-system/detail-tooltips.mjs'
import { scanFloatingPartScopes } from './ui-system/floating-parts.mjs'
import { scanFocusRings } from './ui-system/focus-rings.mjs'
import {
  CONTROL_SIZE_BUDGET,
  LINE_BUDGET,
  scanBorderBudget,
  scanControlSizes,
  scanHiddenRules,
} from './ui-system/lines.mjs'
import {
  NATIVE_TITLES,
  scanNativeTitles,
  scanTooltipKinds,
  scanTooltipSides,
  SIDED_TOOLTIPS,
} from './ui-system/native-titles.mjs'
import { scanNestedScope } from './ui-system/nested-scope.mjs'
import { ONE_LINE_COPIES, scanOneLineCopies } from './ui-system/one-line.mjs'
import { RAW_TEXTS, scanRawTexts } from './ui-system/raw-text.mjs'
import { scanRevealCopies } from './ui-system/reveal.mjs'
import { scanScrollers } from './ui-system/scrollers.mjs'
import { COPIED_PAINT, scanSemanticStateOwnership } from './ui-system/semantic-states.mjs'
import { scanServerWords, SERVER_WORDS } from './ui-system/server-words.mjs'
import { scanSessionIds, SESSION_IDS } from './ui-system/session-ids.mjs'
import { collectVueSources, defaultSourceRoot } from './ui-system/sources.mjs'
import { scanStateNames, STATE_NAME_READS } from './ui-system/state-names.mjs'
import {
  FILL_BUDGET,
  scanMeaningFills,
  scanTokenHygiene,
  scanTypeStyles,
  scanUiSources,
} from './ui-system/styles.mjs'
import { OTHER_TITLES, scanTitleBreaks } from './ui-system/title-breaks.mjs'
import { scanTooltipImports } from './ui-system/tooltip-imports.mjs'
import { scanTreeRoles } from './ui-system/tree-roles.mjs'
import { scanTrimmedWords } from './ui-system/trimmed-word.mjs'
import { scanWaitingWords, WAITING_WORDS } from './ui-system/waiting-words.mjs'

export function scanUiTree(root = defaultSourceRoot) {
  const sources = collectVueSources(root)

  // The ledger describes the product tree. Any other root — a test fixture
  // tree reusing real file names — owes zero lines, so a fixture that draws
  // one is still caught without inheriting the product's entries.
  const product = root === defaultSourceRoot
  const budget = product ? LINE_BUDGET : new Map()
  const sizes = product ? CONTROL_SIZE_BUDGET : new Map()
  const fills = product ? FILL_BUDGET : new Map()
  const titles = product ? OTHER_TITLES : new Map()
  const hints = product ? NATIVE_TITLES : new Map()
  const details = product ? DETAIL_TOOLTIPS : new Map()
  const sided = product ? SIDED_TOOLTIPS : new Map()
  const sessionIds = product ? SESSION_IDS : new Map()
  const serverWords = product ? SERVER_WORDS : new Map()
  const rawTexts = product ? RAW_TEXTS : new Map()
  const waitingWords = product ? WAITING_WORDS : new Map()
  const stateReads = product ? STATE_NAME_READS : new Map()
  const oneLines = product ? ONE_LINE_COPIES : new Map()
  return [
    ...scanUiSources(sources),
    ...scanRevealCopies(sources),
    ...scanSemanticStateOwnership(sources, product ? COPIED_PAINT : new Map()),
    ...scanTokenHygiene(sources),
    ...scanTypeStyles(sources),
    ...scanBorderBudget(sources, budget),
    ...scanMeaningFills(sources, fills),
    ...scanHiddenRules(sources),
    ...scanTrimmedWords(sources),
    ...scanOneLineCopies(sources, oneLines),
    ...scanTitleBreaks(sources, titles),
    ...scanNativeTitles(sources, hints),
    ...scanTooltipKinds(sources, details),
    ...scanTooltipSides(sources, sided),
    ...scanTooltipImports(sources),
    ...scanStateNames(sources, stateReads),
    ...scanSessionIds(sources, sessionIds),
    ...scanServerWords(sources, serverWords),
    ...scanRawTexts(sources, rawTexts),
    ...scanWaitingWords(sources, waitingWords),
    ...scanTreeRoles(sources),
    ...scanControlSizes(sources, sizes),
    ...scanFocusRings(sources),
    ...scanScrollers(sources),
    ...scanColumns(sources),
    ...scanScopeEscapes(sources),
    ...scanNestedScope(sources),
    ...scanFloatingPartScopes(sources),
  ]
}

function run() {
  const violations = scanUiTree()
  if (violations.length) {
    console.error(violations.join('\n'))
    process.exitCode = 1
    return
  }
  console.log('UI system guard passed')
}

const entry = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : ''
if (entry === import.meta.url) run()
