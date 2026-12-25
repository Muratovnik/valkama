/**
 * What a period bar's line gives up, in turn, while it has no room for all it holds: each
 * part is given up only once the line, with every part before it given up, still runs past its
 * end. A spare part (`spare`) is room the line keeps only where it costs nothing else: the line is
 * fitted without it, and it is taken back once the line fits wherever the line still fits with it.
 * The line is laid out with no other part given up first and given up part by part until it fits,
 * whenever its room or what it holds changes, so a part comes back as soon as there is room for it.
 * That happens between two frames, so no frame shows a line that runs past its end. A width that
 * can change nothing, a wider line that gave nothing up or a narrower one that still fits, lays
 * nothing out again: under a panel's edge being dragged, each step laid the page out twice more.
 * There the line gives up more only once it runs past its end, and is fitted anew once the edge
 * is let go.
 *
 * The last thing given up is the one line itself: a line that runs past its end with every part
 * given up becomes two rows (`rows`), as a bar too narrow for one line always is (`narrow`), and
 * those rows give way again from nothing given up, since the second row has the room the first
 * one lacked.
 * The rows change the bar's height inside the browser's measuring of sizes when a resize asked
 * for them; the page's own box, shallower and measured in the same turn, is what lets the browser
 * tell the bar's new height in that frame rather than report a loop.
 *
 * The last part on the line stands at its end; the line runs past it when that part does.
 *
 * News the line may come to say — a refresh that failed — is held while it is fitted (`holding`):
 * drawn by nobody, it takes its room, so the line gives up for it what it would give up once it is
 * said. When it is said, it takes only the room the line left (the filter's field past its words),
 * and nothing else on the line moves.
 */
import type { Ref, WatchSource } from 'vue'
import { computed, nextTick, ref, watch } from 'vue'

import { useResizeObserver } from '@vueuse/core'

import { atEdgeRest, edgeMoves } from '@/shared/lib/movingEdge.ts'

export function useBarRoom(options: {
  /** What else changes what the line holds, read again once it has been drawn. */
  holds: WatchSource[]
  /** The line, whose end nothing on it may pass. */
  line: Readonly<Ref<HTMLElement | null>>
  /** Boxes whose size changing changes what the line needs: the line's own, a count's. */
  observed: Readonly<Ref<HTMLElement | null>>[]
  /** What stands last on the line, at its end. */
  last: () => HTMLElement | null | undefined
  /** Whether the bar is two rows whatever it holds, read as the line is fitted. */
  narrow: () => boolean
  /**
   * The order the parts give way in, by the names their host gives them: a period bar gives up
   * the words a short bar drops from its buttons (`words`), the room between its parts down to a
   * narrow gap (`gaps`) and the end of a period's name (`span`), and its page names its own.
   */
  order: () => readonly string[]
  /**
   * The parts given up before all of `order` and taken back wherever the fitted line holds them,
   * by the names their host gives them; none unless the page names its own.
   */
  spare?: () => readonly string[]
  /** Whether words that may wrap on the line, short of room, took a second line to stand in. */
  wrapped?: () => boolean
}) {
  /** How many parts of `order` are given up. */
  const given = ref(0)
  /** The spare parts given up. */
  const spared = ref<ReadonlySet<string>>(new Set())
  const yielded = computed(
    () => new Set([...options.order().slice(0, given.value), ...spared.value]),
  )
  /** Whether the line gave itself up for two rows. */
  const rows = ref(false)
  /** Whether the line is being fitted, the news it may come to say holding its room. */
  const holding = ref(false)

  function overruns() {
    const line = options.line.value
    if (line && line.scrollWidth > line.clientWidth) return true
    const end = line?.getBoundingClientRect().right
    const last = options.last()?.getBoundingClientRect().right
    // Half a pixel either way is rounding, not a part drawn past the end.
    const past = end !== undefined && last !== undefined && last > end + 0.5
    return past || (options.wrapped?.() ?? false)
  }

  /** The newest fit asked for; an older one still under way stops when it sees a newer. */
  let asked = 0

  /**
   * Lays the line out on two rows or one with nothing but the spare parts given up, gives parts up
   * until it fits, then takes back each spare part it still fits with; whether it still runs past
   * its end with all of them given up.
   */
  async function giveWay(run: number, wrapped: boolean) {
    const spare = options.spare?.() ?? []
    rows.value = wrapped
    given.value = 0
    spared.value = new Set(spare)
    await nextTick()
    while (run === asked && given.value < options.order().length && overruns()) {
      given.value += 1
      await nextTick()
    }
    for (const part of spare) {
      if (run !== asked || overruns()) break
      spared.value = new Set([...spared.value].filter((other) => other !== part))
      await nextTick()
      if (run !== asked || !overruns()) continue
      spared.value = new Set([...spared.value, part])
      await nextTick()
    }
    return run === asked && overruns()
  }

  /** The width the line was last fitted at, none until it was. */
  let fitted: number | null = null

  /** Fits the line on one row while that can hold it, and on two once it cannot. */
  async function fit() {
    const run = (asked += 1)
    const width = options.line.value?.clientWidth ?? null
    fitted = null
    holding.value = true
    if (options.narrow() || (await giveWay(run, false))) await giveWay(run, true)
    if (run !== asked) return
    holding.value = false
    fitted = width
  }

  const fitAtRest = atEdgeRest(() => void fit())

  /**
   * Whether the line stands as it was fitted at a width of its own that changed alone. A wider
   * line has something to take back only where it gave something up. A narrower one needs what it
   * needed, so it is asked only whether it still fits, with the news it may come to say in its room.
   */
  async function stands() {
    const width = options.line.value?.clientWidth ?? 0
    if (fitted === null) return false
    if (edgeMoves.value) {
      fitAtRest()
      return !overruns()
    }
    if (width === fitted || options.narrow() !== rows.value) return false
    if (width > fitted) {
      if (rows.value || yielded.value.size > 0) return false
      fitted = width
      return true
    }
    const run = (asked += 1)
    holding.value = true
    await nextTick()
    if (run !== asked) return true
    if (overruns()) return false
    holding.value = false
    fitted = width
    return true
  }

  async function resized(box: HTMLElement | null) {
    if (box !== options.line.value || !(await stands())) await fit()
  }

  // Before the first frame, which the observers answer after: a line that takes two rows there
  // moved the whole page under it, 0.36 of the window at 1024px.
  watch(options.line, () => void fit(), { flush: 'post' })
  for (const box of options.observed) useResizeObserver(box, () => void resized(box.value))
  watch([...options.holds, options.order], () => void fit(), { flush: 'post' })

  return {
    /** Whether the line has given up `part`. */
    gave: (part: string) => yielded.value.has(part),
    /** Whether the bar is two rows: a narrow one, or a line that gave itself up, its last part. */
    rows: computed(() => rows.value),
    /** Whether the line is being fitted: the news it may come to say takes its room, unseen. */
    holding: computed(() => holding.value),
  }
}
