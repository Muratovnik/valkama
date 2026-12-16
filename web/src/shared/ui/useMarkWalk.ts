/**
 * The one place Tab lands among a chart's marks, and where the arrows take it from there: a ring's
 * sectors (`DonutChart`), a ranked chart's rows (`RankedBars`), a legend's entries (`ChartLegend`)
 * and the names and periods of small charts (`SmallMultiples`). A chart is one stop for Tab, not a
 * stop a mark: Tab passed every row of a ranked chart that opened something, and none of one that
 * only showed, whose hints the keyboard then never reached. A period chart walks its periods and
 * their segments by a cursor of its own (`useChartCursor`), and a step line its readings
 * (`useStepWalk`).
 *
 * The marks come as lines of keys in reading order (`lines`): a chart of small charts is a line a
 * chart, its name and then its periods, and any other chart a line a mark. → and ← go to the next
 * and the previous mark in that order, ↓ and ↑ to the next and the previous line, to the mark at
 * the same place in it or its last where it is shorter, and Home and End to the first and the last
 * mark. A ring (`round`) goes on past its end to its start and back; any other chart stops at its
 * ends, as a list's rows do (`useListKeys`).
 *
 * The stop is the mark last stood on, by the keyboard or a press, while the chart still draws it,
 * else the first. A mark carries its key as `data-walk`, which is how a move finds it; a key a
 * mark's walk does not know is left to the mark.
 */
import type { Ref } from 'vue'
import { computed, nextTick, ref } from 'vue'

import { walkFocus } from '@/shared/lib/moveFocus.ts'
import { horizontalStep } from '@/shared/lib/navigationKeys.ts'

const DOWN: Record<string, 1 | -1> = { ArrowDown: 1, ArrowUp: -1 }

interface Place {
  at: number
  line: number
}

export function useMarkWalk(
  root: Ref<Element | null>,
  lines: () => readonly (readonly string[])[],
  { round = false, vertical = false }: { round?: boolean; vertical?: boolean } = {},
) {
  const stood = ref<string | null>(null)
  const flat = computed(() => lines().flat())
  const stop = computed(() =>
    stood.value !== null && flat.value.includes(stood.value) ? stood.value : flat.value[0],
  )

  /** Where `key` stands among the lines, or null for a key no mark of them carries. */
  function placeOf(key: string): Place | null {
    const all = lines()
    for (const [line, keys] of all.entries()) {
      const at = keys.indexOf(key)
      if (at >= 0) return { line, at }
    }
    return null
  }

  /** The step `by` along the whole order from `index` of `count`, round or held at the ends. */
  function along(index: number, by: number, count: number): number {
    const to = index + by
    return round ? (to + count) % count : Math.min(Math.max(to, 0), count - 1)
  }

  /** The key a key on the mark of `key` moves to; undefined for a key the walk leaves alone. */
  function nextOf(key: string, pressed: string): string | undefined {
    const all = lines()
    const keys = flat.value
    const index = keys.indexOf(key)
    if (index < 0) return undefined
    if (vertical && (pressed === 'ArrowLeft' || pressed === 'ArrowRight')) return undefined
    const to = horizontalStep(index, keys.length, pressed)
    if (to !== undefined) return keys[along(index, to - index, keys.length)]
    const down = DOWN[pressed]
    const place = placeOf(key)
    if (down === undefined || !place) return undefined
    const line = all[along(place.line, down, all.length)] ?? []
    return line[Math.min(place.at, line.length - 1)]
  }

  /** The mark of `key` is in the page's order only while it is the stop. */
  const tabStop = (key: string): 0 | -1 => (key === stop.value ? 0 : -1)

  /** A mark took focus, from a key or a press: the next Tab comes back to it. */
  function stand(key: string) {
    stood.value = key
  }

  /** A key on the mark of `key`: a move where it is one of the walk's, else nothing. */
  async function walk(event: KeyboardEvent, key: string) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const next = nextOf(key, event.key)
    if (next === undefined) return
    event.preventDefault()
    stood.value = next
    await nextTick()
    walkFocus(root.value?.querySelector<HTMLElement>(`[data-walk="${CSS.escape(next)}"]`))
  }

  /**
   * What makes an element the mark of `key`: its key, whether Tab lands on it now, and the keys and
   * the focus the walk hears on it. A mark with keys of its own, as a ring's sector that is pressed,
   * takes the parts it needs instead.
   */
  const markAttrs = (key: string) => ({
    'data-walk': key,
    'tabindex': tabStop(key),
    'onKeydown': (event: KeyboardEvent) => walk(event, key),
    'onFocus': () => stand(key),
  })

  return { markAttrs, stand, tabStop, walk }
}
