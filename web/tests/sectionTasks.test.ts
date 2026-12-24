/**
 * Whose a remark on a plan is. The order comes from the owner's decision that a remark reaches
 * the task that works on the section: the nearest section first, a task at work before one that
 * waits, and a goal, which nobody holds, last.
 */
import { describe, expect, it } from 'vitest'

import { rankSectionTasks } from '@/features/text-remark/sectionTasks.ts'

import type { NamingWorkItem } from '@/shared/api/planningSearchApi.ts'

const PLAN = 'docs/plan.md'
const task = (reference: string, source: string, category?: string) =>
  ({
    reference,
    source,
    state: category ? { name: category, category } : null,
  }) as unknown as NamingWorkItem
const names = (items: readonly NamingWorkItem[]) => items.map(({ reference }) => reference)

describe('rankSectionTasks', () => {
  it('puts the nearest section first, work under way before waiting work and a goal last', () => {
    const ranked = rankSectionTasks(
      [
        task('QA-1', `${PLAN}#kb:stage`, 'active'),
        task('QA-2', `${PLAN}#kb:step`),
        task('QA-3', `${PLAN}#kb:step`, 'ready'),
        task('QA-4', `${PLAN}#kb:step`, 'active'),
      ],
      PLAN,
      ['kb:step', 'kb:stage'],
    )
    expect(names(ranked.leading)).toEqual(['QA-4', 'QA-3', 'QA-2', 'QA-1'])
    expect(ranked.naming).toEqual([])
  })

  it('keeps apart a task of another section, of another file and one that only names the plan', () => {
    const ranked = rankSectionTasks(
      [
        task('QA-1', `${PLAN}#kb:other`, 'ready'),
        task('QA-2', 'docs/other.md#kb:step', 'active'),
        task('QA-3', '', 'ready'),
        task('QA-4', String.raw`docs\Plan.md#kb:step`, 'ready'),
      ],
      PLAN,
      ['kb:step'],
    )
    expect(names(ranked.leading)).toEqual(['QA-4'])
    expect(names(ranked.naming)).toEqual(['QA-2', 'QA-1', 'QA-3'])
  })
})
