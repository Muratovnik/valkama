/**
 * An open task nobody holds whose outcome is already written: marked where work is chosen,
 * the tile and the list, and kept by the filter's condition «Has an outcome». The server says
 * which tasks those are; a task whose record does not say so is never marked.
 */
import { describe, expect, it } from 'vitest'

import { tokenName } from '@/features/work-filter/filterOptions.ts'

import { facetMarks, printsFacet, surfaceMarks } from '@/entities/work-item/utils/facets.ts'
import {
  addToken,
  filterRouteState,
  matchesWorkFilter,
  readWorkFilter,
} from '@/entities/work-item/utils/workFilter.ts'

import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { validateManifestRouteState } from '@/shared/api/platformRoute.ts'
import { semanticStatePresentation } from '@/shared/lib/uiSystem.ts'

import { boardItem, references } from './fixtures/board.ts'
import { i18n } from './support/workItemBoardHarness.ts'

const { t } = i18n().global
const left = boardItem(1, 'todo', { left_with_summary: true })
const untouched = boardItem(2, 'todo')

describe('the mark of a task left with its outcome written', () => {
  it('stands on the tile and in the list, as a sign and words with the whole sentence its name', () => {
    for (const surface of ['tile', 'list'] as const) {
      const [mark, ...rest] = facetMarks('outcome', surface, left)
      expect(rest).toEqual([])
      expect(mark).toMatchObject({
        form: 'glyph-word',
        glyph: 'outcome',
        short: { key: 'workItem.facet.summarized' },
        text: { key: 'workItem.facet.outcome' },
      })
      // Quiet: nothing is wrong with the task.
      expect(semanticStatePresentation(mark.tone).tone).toBe('neutral')
      expect(facetMarks('outcome', surface, untouched)).toEqual([])
    }
    // The card shows the outcome itself.
    expect(printsFacet('outcome', 'card', left)).toBe(false)
  })

  it('stands beside why the queue holds the task back, neither in place of the other', () => {
    const asked = boardItem(3, 'todo', { left_with_summary: true, withheld: ['question'] })
    const marks = surfaceMarks('tile', asked, {}, ['readiness', 'outcome'])
    expect(marks.map((mark) => mark.value)).toEqual(['summarized', 'withheld'])
  })
})

describe('the condition «Has an outcome»', () => {
  const filter = addToken({ text: '' }, { facet: 'summarized' })

  it('keeps those tasks and nothing else', () => {
    const kept = [left, untouched].filter((item) => matchesWorkFilter(item, filter))
    expect(references(kept)).toEqual(['MAIN-1'])
    expect(tokenName({ facet: 'summarized' }, t)).toBe('Has an outcome')
  })

  it('rides an address the planning manifest admits', () => {
    const planning = OFFLINE_MODULE_FALLBACK.find((module) => module.module_id === 'planning')
    if (!planning) throw new Error('no planning manifest')
    const state = filterRouteState(filter)
    expect(state).toEqual({ summarized: true })
    expect(validateManifestRouteState(planning, state)).toEqual(state)
    expect(readWorkFilter(state)).toEqual(filter)
  })
})
