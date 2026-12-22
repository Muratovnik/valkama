/**
 * The labels of an item as the facet registry draws them (`facets.ts`): a chip per label,
 * as many as the surface's rule and the line have room for, and a disclosure that counts
 * the rest and folds them back.
 */
import type {
  FacetContext,
  FacetMark,
  FacetRule,
  FacetSubject,
} from '@/entities/work-item/utils/facets.ts'

/** A label carries no meaning colour, as the state owner says it. */
const PLAIN = { dimension: 'work-item-facet', state: 'plain' } as const

export function labelMarks(
  item: FacetSubject,
  rule: FacetRule,
  context: FacetContext,
): FacetMark[] {
  const labels = item.labels ?? []
  const room = Math.max(0, context.labelRoom ?? Infinity)
  const limit = Math.min(rule.limit ?? Infinity, room)
  const rest = labels.length - limit
  const expanded = rest > 0 && context.labelsExpanded
  const shown = expanded ? labels : labels.slice(0, limit)
  const base = { facet: 'labels', glyph: null, tone: PLAIN } as const
  const chips = shown.map<FacetMark>((label) => ({
    ...base,
    value: label,
    form: rule.form,
    text: { literal: label },
    filter: { facet: 'labels', value: label },
    quiet: false,
  }))
  if (rest <= 0) return chips
  const text = expanded
    ? { key: 'workItem.facet.lessLabels' }
    : { key: 'workItem.facet.moreLabels', params: { count: rest } }
  chips.push({
    ...base,
    value: `+${rest}`,
    form: 'word',
    text,
    filter: null,
    quiet: true,
  })
  return chips
}
