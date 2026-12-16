/**
 * Where the reader is in a document drawn by one viewer, as the view asks for it: to come
 * back after a link, to stay put as the text changes under them, and to go on from the same
 * place in the viewer of another host. The line it comes to is where the editor opens.
 */
import { nextTick, onBeforeUnmount, onMounted, watch } from 'vue'
import type { Ref, ShallowRef } from 'vue'

import { useEventListener, useResizeObserver } from '@vueuse/core'

import type {
  DocumentView,
  HeldLink,
  ReaderPlace,
} from '@/widgets/document-viewer/composables/useDocumentView.ts'

import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { RichDocument } from '@/shared/lib/richText.ts'
import { suffixTarget } from '@/shared/lib/textReferences.ts'

/** What the viewer's text can say about its blocks. */
interface DocumentBlocks {
  box: (index: number) => HTMLElement | null
  indexOf: (element: Element) => number
  topIndex: (scroller: HTMLElement) => number
}

const nothing = () => {}

/** A block of the text and how far down it the scroller's top edge stands. */
type TextPlace = Pick<ReaderPlace, 'block' | 'within'>

/**
 * What in a block takes focus by itself: the links and the copy buttons of its text. A
 * reference that acts is a button by its role, being inline (`RichInlines`).
 */
const CONTROLS = 'a[href], button, [role="button"]'
const controlsOf = (box: HTMLElement | null | undefined) => [
  ...(box?.querySelectorAll<HTMLElement>(CONTROLS) ?? []),
]

/** Whether any of a box stands in the scroller's window. */
function inView(box: HTMLElement | null, scroller: HTMLElement): boolean {
  if (!box) return false
  const shown = scroller.getBoundingClientRect()
  const { top, bottom } = box.getBoundingClientRect()
  return bottom > shown.top && top < shown.bottom
}

export function useReaderPlace(options: {
  anchorMissing: Ref<string>
  marked: ShallowRef<ReadonlySet<number>>
  parsed: Readonly<ShallowRef<RichDocument | null>>
  root: Ref<HTMLElement | null>
  scroller: Ref<HTMLElement | null>
  text: Readonly<Ref<DocumentBlocks | null>>
  view: DocumentView
  focusHead: () => void
}) {
  const { anchorMissing, marked, parsed, root, scroller, text, view } = options

  /**
   * Kept by the heading above the reader: what was added or cut above it then moves nothing
   * they are reading. Without a heading above them the scroller holds its own place, which
   * the browser keeps as the text changes under it.
   */
  function holdPlace(): () => void {
    const shown = parsed.value
    const body = scroller.value
    const blocks = text.value
    if (!shown || !body || !blocks) return nothing
    for (let index = blocks.topIndex(body); index >= 0; index--) {
      const entry = shown.blocks[index]
      const box = blocks.box(index)
      const anchor = entry?.block.kind === 'heading' ? entry.anchors.at(-1) : undefined
      if (anchor && box) {
        const past = body.scrollTop - box.offsetTop
        return () => {
          const at = parsed.value?.blocks.findIndex(({ anchors }) => anchors.includes(anchor)) ?? -1
          const found = at === -1 ? null : text.value?.box(at)
          if (found) scroller.value?.scrollTo({ top: found.offsetTop + past })
        }
      }
    }
    return nothing
  }

  /** The block at the scroller's top and how far down it, which outlasts a change of width. */
  function placeInText(): TextPlace {
    const body = scroller.value
    const blocks = text.value
    const block = body && blocks ? blocks.topIndex(body) : -1
    const box = block === -1 ? null : blocks?.box(block)
    const edge = body?.getBoundingClientRect().top ?? 0
    const measure = box?.getBoundingClientRect()
    const within = measure?.height ? (edge - measure.top) / measure.height : 0
    return { block, within }
  }

  /** That block back at the top, as far down it as before, at whatever width the text has now. */
  function goTo(place: TextPlace) {
    const body = scroller.value
    const box = place.block === -1 ? null : text.value?.box(place.block)
    if (!body || !box) return
    const measure = box.getBoundingClientRect()
    const top = measure.top - body.getBoundingClientRect().top
    body.scrollTop += top + place.within * measure.height
  }

  function leavePlace(): ReaderPlace {
    const blocks = text.value
    const active = document.activeElement
    let focus: ReaderPlace['focus'] = 'outside'
    if (active && root.value?.contains(active)) {
      const holding = blocks?.indexOf(active) ?? -1
      focus = holding === -1 ? 'head' : holding
    }
    return { ...placeInText(), focus, marked: [...marked.value], missing: anchorMissing.value }
  }

  /** The reader as the host before this one left them, at this host's width. */
  async function takePlace(place: ReaderPlace) {
    marked.value = new Set(place.marked)
    anchorMissing.value = place.missing
    await nextTick()
    goTo(place)
    if (place.focus === 'head') options.focusHead()
    else if (typeof place.focus === 'number')
      text.value?.box(place.focus)?.focus({ preventScroll: true })
  }

  /**
   * The same viewer made narrower or wider, as when the pane beside it moves, wraps its text
   * again, and the browser's own anchoring does not keep the reader's block where it stood.
   * The place is kept at each width the text stands at, and a change of width brings it back.
   * A scroll heard after the width changed and before that is the wrapping, not the reader.
   */
  let held: { place: TextPlace; width: number } | null = null
  useEventListener(
    scroller,
    'scroll',
    () => {
      const width = scroller.value?.clientWidth ?? 0
      if (!width || (held && held.width !== width)) return
      held = { place: placeInText(), width }
    },
    { passive: true },
  )
  useResizeObserver(scroller, () => {
    const width = scroller.value?.clientWidth ?? 0
    if (!held || !width || held.width === width) return
    goTo(held.place)
    held = { place: held.place, width }
  })
  // Another text, or the same one read again, numbers its blocks anew.
  watch(parsed, () => {
    held = null
  })

  /** The control in the text that holds focus, by its block and its place in it. */
  function heldLink(): HeldLink | null {
    const active = document.activeElement
    const blocks = text.value
    if (!(active instanceof HTMLElement) || !blocks || !root.value?.contains(active)) return null
    const block = blocks.indexOf(active)
    const nth = block === -1 ? -1 : controlsOf(blocks.box(block)).indexOf(active)
    return nth === -1 ? null : { block, nth }
  }

  /**
   * Focus back on a control the reader left by, ringed as the way back was asked for
   * (`moveFocus`); false when the text no longer has it.
   */
  function focusLink(link: HeldLink): boolean {
    const control = controlsOf(text.value?.box(link.block))[link.nth]
    moveFocus(control, { preventScroll: true })
    return control !== undefined && document.activeElement === control
  }

  const detach = view.attachReader({
    hold: holdPlace,
    leave: leavePlace,
    link: heldLink,
    position: () => scroller.value?.scrollTop ?? 0,
  })
  onBeforeUnmount(detach)
  onMounted(() => {
    const handed = view.takeOver()
    if (handed) void takePlace(handed)
  })

  /**
   * The source line the reader is at, for an editor to open on. A link that sent them to a
   * line or an anchor names it while the block it marked is still in view, even where the
   * text ends too soon for that block to reach the top; after that, the first line of the
   * top block in view is where they are. The block that starts above the edge may end above
   * it too, in the room before a heading, and then the reader is at the next one.
   */
  function lineAt(): number | null {
    const shown = parsed.value
    const body = scroller.value
    const blocks = text.value
    if (!shown || !body || !blocks) return null
    const sent = Math.min(...marked.value)
    if (Number.isFinite(sent) && inView(blocks.box(sent), body)) {
      const aim = suffixTarget(view.place.value?.suffix ?? '')
      return aim?.kind === 'lines' ? aim.first : (shown.blocks[sent]?.firstLine ?? null)
    }
    const top = blocks.topIndex(body)
    const read = inView(blocks.box(top), body) ? top : top + 1
    return (shown.blocks[read] ?? shown.blocks[top])?.firstLine ?? null
  }

  /** Keep a link's range or anchor until the reader has moved past it. */
  function windowSuffix() {
    const body = scroller.value
    const sent = Math.min(...marked.value)
    const suffix = view.place.value?.suffix ?? ''
    if (!body?.clientHeight || !text.value) return suffix
    if (Number.isFinite(sent) && inView(text.value.box(sent), body)) return suffix
    if (!body.scrollTop && !Number.isFinite(sent)) return suffix
    const line = lineAt()
    return line ? `:${line}` : suffix
  }

  return { focusLink, lineAt, windowSuffix }
}
