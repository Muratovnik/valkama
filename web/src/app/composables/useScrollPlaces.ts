/**
 * How far each open tab is scrolled, kept across a refresh.
 *
 * A tab that is only hidden keeps its own place: its panel stays in the page. A refresh draws
 * every panel anew, so as the page goes each scrolled part of a panel is written down by its
 * path through the panel, and every section keeps its place without saying anything about it.
 * Drawn again, a tab is brought back there as its reads fill it, until it holds or the reader
 * takes over. A place belongs to the address it was read at: the tab opened at another section or
 * filter shows it from the start, and so does an address opened anew, which may ask for a place of
 * its own. A path the new page does not have is simply not restored.
 *
 * A conversation is counted from its end, since earlier messages arrive above the place. The end
 * itself is kept too: a conversation opened anew may stand at the start of its last answer.
 */
import { nextTick, onScopeDispose, watch } from 'vue'
import type { Ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import { strictObject, z } from '@/shared/api/contract.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const STORAGE_KEY = 'valkama-workspace-places'
/** Long enough for a slow read; a place reached holds for this many frames before it is let go. */
const PATIENCE_MS = 10_000
const HELD_FRAMES = 20

const place = strictObject({
  path: z.array(z.number().int().nonnegative()),
  left: z.number(),
  top: z.number(),
  fromEnd: z.boolean(),
})
type Place = z.infer<typeof place>
const kept = strictObject({ address: z.string(), places: z.array(place) })
type Kept = z.infer<typeof kept>
const saved = z.record(z.string(), kept)

interface Tab {
  key: string
  route?: PlatformRoute
}
const addressOf = (tab?: Tab) => (tab?.route ? serializePlatformRoute(tab.route) : '')

const panelOf = (root: HTMLElement | null, key: string) =>
  root?.querySelector<HTMLElement>(`[data-workspace-panel][data-key="${CSS.escape(key)}"]`)

function pathTo(panel: Element, node: Element) {
  const path: number[] = []
  for (let at = node; at !== panel; at = at.parentElement ?? panel)
    path.unshift([...(at.parentElement?.children ?? [])].indexOf(at))
  return path
}

function atPath(panel: Element, path: readonly number[]) {
  let at: Element | undefined = panel
  for (const index of path) at = at?.children[index]
  return at
}

const endOf = (node: Element) => node.scrollHeight - node.clientHeight

function placesIn(panel: Element): Place[] {
  return [panel, ...panel.querySelectorAll('*')].flatMap((node) => {
    const fromEnd = node.closest('[data-conversation-feed]') !== null
    const top = fromEnd ? endOf(node) - node.scrollTop : node.scrollTop
    const moved = node.scrollLeft > 0 || node.scrollTop > 0
    return moved ? [{ path: pathTo(panel, node), left: node.scrollLeft, top, fromEnd }] : []
  })
}

/** Bring one part back, and say whether it stands where it was. */
function bring(panel: Element, { path, left, top, fromEnd }: Place) {
  const node = atPath(panel, path)
  if (!node) return false
  const wanted = Math.max(0, fromEnd ? endOf(node) - top : top)
  if (Math.abs(node.scrollTop - wanted) > 1) node.scrollTop = wanted
  if (Math.abs(node.scrollLeft - left) > 1) node.scrollLeft = left
  const reachable = !fromEnd || endOf(node) >= top
  return (
    reachable && Math.abs(node.scrollTop - wanted) <= 1 && Math.abs(node.scrollLeft - left) <= 1
  )
}

/** Whether the page was opened by its address, and not refreshed or returned to. */
function openedAnew() {
  return 'getEntriesByType' in performance
    ? performance
        .getEntriesByType('navigation')
        .some((loaded) => 'type' in loaded && loaded.type === 'navigate')
    : false
}

function readPlaces(): Record<string, Kept> {
  try {
    return saved.parse(JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}'))
  } catch {
    // No storage, or a record of another build: every tab opens at its start.
    return {}
  }
}

export function useScrollPlaces(
  workspace: Readonly<Ref<HTMLElement | null>>,
  tabs: () => readonly Tab[],
  visible: (key: string) => boolean,
) {
  const waiting = readPlaces()
  const running = new Map<string, number>()

  function stop(key: string) {
    cancelAnimationFrame(running.get(key) ?? 0)
    running.delete(key)
    Reflect.deleteProperty(waiting, key)
  }

  function restore(key: string) {
    const wanted = waiting[key]
    if (!wanted || running.has(key)) return
    const until = performance.now() + PATIENCE_MS
    let held = 0
    const frame = () => {
      if (addressOf(tabs().find((tab) => tab.key === key)) !== wanted.address) return stop(key)
      const panel = panelOf(workspace.value, key)
      // A hidden panel has no reader to bring anything back for. It goes on once shown again.
      if (panel && !panel.inert) {
        const stands = wanted.places.map((one) => bring(panel, one)).every(Boolean)
        held = stands ? held + 1 : 0
      }
      if (held >= HELD_FRAMES || performance.now() > until) stop(key)
      else running.set(key, requestAnimationFrame(frame))
      return undefined
    }
    running.set(key, requestAnimationFrame(frame))
  }

  // An address opened anew, unlike a refresh, may ask for a place of its own.
  let asked = openedAnew()
  watch(
    () =>
      tabs()
        .map((tab) => tab.key)
        .filter((key) => visible(key)),
    async (keys) => {
      if (asked && keys.length) {
        asked = false
        for (const key of keys) stop(key)
      }
      await nextTick()
      for (const key of keys) restore(key)
    },
    { immediate: true },
  )
  // The reader's own scroll wins over a place still being brought back.
  useEventListener(
    workspace,
    ['wheel', 'pointerdown', 'touchstart', 'keydown'],
    (event) => {
      const key =
        event.target instanceof Element
          ? event.target.closest<HTMLElement>('[data-workspace-panel]')?.dataset.key
          : undefined
      if (key) stop(key)
    },
    { capture: true, passive: true },
  )
  useEventListener(window, 'pagehide', () => {
    const now: Record<string, Kept> = {}
    for (const tab of tabs()) {
      const { key } = tab
      const panel = panelOf(workspace.value, key)
      const places = panel ? placesIn(panel) : []
      // A tab nobody has opened since the last refresh still has the place it had then.
      if (waiting[key]) now[key] = waiting[key]
      else if (places.length) now[key] = { address: addressOf(tab), places }
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(now))
    } catch {
      // Storage that refuses the write costs the place, not the tab.
    }
  })
  onScopeDispose(() => {
    for (const key of running.keys()) cancelAnimationFrame(running.get(key) ?? 0)
  })
}
