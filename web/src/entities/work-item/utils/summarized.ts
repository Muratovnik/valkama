/**
 * A task that is open, held by nobody and already has its outcome written.
 *
 * It reads like one nobody has touched, in a column work is taken from, so finished work
 * is done a second time. The server says which tasks those are (`left_with_summary`), by
 * one rule for the board, the list and the agents' queue; nothing here decides it again.
 */
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

/** Whether the item is such a task; a surface that carries less of an item says no. */
export const isSummarized = (item: Partial<Pick<WorkItemBrief, 'left_with_summary'>>): boolean =>
  item.left_with_summary === true

/**
 * Its mark as the facet registry draws it (`facets.ts`): the sign the card gives an
 * outcome and two words, with the whole sentence, where the outcome is to be read, as the
 * name and hover text. Quiet, since nothing is wrong with the task.
 */
export const summarizedMark = <Form extends string>(form: Form) => ({
  facet: 'outcome' as const,
  value: 'summarized',
  form,
  glyph: 'outcome' as const,
  text: { key: 'workItem.facet.outcome' },
  short: { key: 'workItem.facet.summarized' },
  tone: { dimension: 'work-item-facet' as const, state: 'plain' as const },
  filter: null,
  quiet: true,
})
