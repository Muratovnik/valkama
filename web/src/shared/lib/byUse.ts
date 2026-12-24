import { collatorOf } from '@/shared/lib/collator.ts'

/**
 * Values by how many times each occurs, then by name as the interface's language
 * (`locale`) orders them: the common ones first.
 */
export function byCount(counts: Iterable<readonly [string, number]>, locale: string): string[] {
  const collator = collatorOf(locale)
  return [...counts]
    .sort(([left, most], [right, more]) => more - most || collator.compare(left, right))
    .map(([value]) => value)
}

/**
 * The same of values as they occur.
 *
 * What the board's filter menu and the new-task dialog both offer from the labels a
 * space already uses, so the two lists read in one order.
 */
export function byUse(values: readonly string[], locale: string): string[] {
  const counts = new Map<string, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  return byCount(counts, locale)
}
