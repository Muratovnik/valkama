/**
 * The live-work list in the browser: an `EventSource` that counts what a tab opens and
 * delivers `event: live` frames as the server does, the pin's route, and the rail's rows as
 * the specs read them.
 *
 * The server sends a stream the current frame when it opens and every later one to each
 * stream that is open. Here the current frame is the last one a spec delivered or the pin
 * answered with; until a spec delivers one there is none, as if the server had not yet
 * computed it, so a spec decides when the first frame lands. A tab briefly holds two
 * streams at its start, and the shell closes its own once the space's stream has delivered:
 * a frame sent at open is what ends that, as it does against the server.
 *
 * Installed after the backend, whose quiet stream it replaces.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'

/**
 * A space's head stands as tall as a row, and so do its fold and the quiet rows' fold: no
 * button's own floor.
 */
export async function headsHold(page: Page, within: string, rowHeight: number) {
  const heads = await page
    .locator(within)
    .evaluate((root) =>
      [...root.querySelectorAll('.nav-tree-head, .nav-tree-fold, .nav-fold-toggle')].map(
        (node) => node.getBoundingClientRect().height,
      ),
    )
  expect(heads.length).toBeGreaterThan(0)
  for (const height of heads) expect(Math.abs(height - rowHeight)).toBeLessThanOrEqual(0.5)
}

/** The title has the row's whole width, and the agent count stands on the line under it. */
export async function titleOwnsTheLine(row: Locator) {
  const parts = ['.nav-row-link', '.nav-row-title', '.nav-row-detail', '.nav-row-meta']
  const [link, title, detail, count] = await Promise.all(
    parts.map((part) => row.locator(part).boundingBox()),
  )
  if (!link || !title || !count || !detail)
    throw new Error('an active row needs a title, count and status')
  expect(title.x + title.width).toBeCloseTo(link.x + link.width, 0)
  expect(detail.y).toBeGreaterThanOrEqual(title.y + title.height - 1)
  expect(detail.x).toBeCloseTo(title.x, 0)
  expect(count.y).toBeGreaterThanOrEqual(detail.y - 1)
  expect(count.x + count.width).toBeLessThanOrEqual(detail.x + detail.width + 0.5)
}

export interface LiveStreams {
  /** Mark the last frame stale without removing its destinations. */
  drop: () => Promise<void>
  /** Make this the current frame and deliver it as `event: live` to every open stream. */
  live: (frame: LiveFrame) => Promise<void>
  /** The streams the page has made since it loaded, open or closed, by address. */
  made: () => Promise<string[]>
  /** The addresses of the streams open now. */
  open: () => Promise<string[]>
}

type Streams = {
  current: (data: string) => void
  drop: () => void
  live: (data: string) => void
  made: () => string[]
  open: () => string[]
}

export async function installLiveStreams(
  page: Page,
  options: {
    /**
     * A stream that opens is sent the current frame, as the server sends it. Off, a frame
     * reaches only the streams open when a spec delivers it, so a spec can hold a stream
     * without its first frame for as long as it needs.
     */
    sendOnOpen?: boolean
  } = {},
): Promise<LiveStreams> {
  await page.addInitScript((sendOnOpen: boolean) => {
    type Listener = (event: Event) => void
    const open: CountedEventSource[] = []
    const made: string[] = []
    let current: string | null = null
    class CountedEventSource {
      readonly url: string
      readonly readyState = 1
      readonly withCredentials = false
      private readonly listeners = new Map<string, Set<Listener>>()
      constructor(url: string | URL) {
        this.url = String(url)
        made.push(this.url)
        open.push(this)
        // After the caller has added its listeners, as a frame comes over the network.
        if (sendOnOpen)
          setTimeout(() => {
            if (current !== null && open.includes(this))
              this.fire(new MessageEvent('live', { data: current }))
          }, 0)
      }
      addEventListener(type: string, listener: Listener) {
        const known = this.listeners.get(type) ?? new Set<Listener>()
        known.add(listener)
        this.listeners.set(type, known)
      }
      removeEventListener(type: string, listener: Listener) {
        this.listeners.get(type)?.delete(listener)
      }
      fire(event: Event) {
        for (const listener of this.listeners.get(event.type) ?? []) listener(event)
      }
      dispatchEvent() {
        return true
      }
      close() {
        const index = open.indexOf(this)
        if (index !== -1) open.splice(index, 1)
      }
    }
    Object.defineProperty(window, 'EventSource', {
      configurable: true,
      value: CountedEventSource,
    })
    Object.defineProperty(window, '__liveStreams', {
      configurable: true,
      value: {
        current: (data: string) => {
          current = data
        },
        open: () => open.map((stream) => stream.url),
        made: () => [...made],
        drop: () => {
          // A listener can close its stream and splice the open list.
          const connected = open.slice()
          for (const stream of connected) stream.fire(new Event('error'))
        },
        live: (data: string) => {
          current = data
          for (const stream of open) stream.fire(new MessageEvent('live', { data }))
        },
      } satisfies Streams,
    })
  }, options.sendOnOpen ?? true)
  return {
    drop: () =>
      page.evaluate(() => (window as unknown as { __liveStreams: Streams }).__liveStreams.drop()),
    live: (frame) =>
      page.evaluate((data) => {
        ;(window as unknown as { __liveStreams: Streams }).__liveStreams.live(data)
      }, JSON.stringify(frame)),
    made: () =>
      page.evaluate(() => (window as unknown as { __liveStreams: Streams }).__liveStreams.made()),
    open: () =>
      page.evaluate(() => (window as unknown as { __liveStreams: Streams }).__liveStreams.open()),
  }
}

/**
 * The pin's route: what it was sent, and the frame it answers with. That frame is the
 * server's current one from then on, so a stream opened later is sent it.
 */
export async function servePins(page: Page, answer: (body: unknown) => LiveFrame) {
  const sent: unknown[] = []
  await page.route('**/api/planning/work-item/pin', async (route) => {
    const body = route.request().postDataJSON() as unknown
    sent.push(body)
    const frame = JSON.stringify(answer(body))
    await page.evaluate((data) => {
      ;(window as unknown as { __liveStreams?: Streams }).__liveStreams?.current(data)
    }, frame)
    return route.fulfill({ contentType: 'application/json', body: frame })
  })
  return sent
}

/** Open every fold of a list, so that every row of the frame stands in it. */
export async function openFolds(page: Page, within: string) {
  for (const fold of await page.locator(`${within} .nav-fold-toggle`).all()) await fold.click()
  await page.mouse.move(0, 0)
}

/** Open the conversations of a space in the rail, which stand folded to their number. */
export async function unfoldConversations(page: Page, space: string) {
  const fold = page
    .locator(`[data-nav-space="${space}"]`)
    .getByRole('button', { name: /^(?:Conversations in|Беседы в)/u })
  await expect(fold).toHaveAttribute('aria-expanded', 'false')
  await fold.click()
  await expect(fold).toHaveAttribute('aria-expanded', 'true')
}

/** The rail's row of an item, by its reference, in the list or in the phone's panel. */
export const liveRow = (page: Page, reference: string, within = '.nav-work-list') =>
  page.locator(`${within} .nav-row`, {
    has: page.locator(`.nav-row-link[aria-label^="${reference} "]`),
  })

/**
 * Nothing in the list draws a ring or an edge while the keyboard has not reached it. The
 * reset gives every element a solid border of no width, so an edge is one that is drawn:
 * a style and a width. The search field has a permanent edge, which becomes its ring
 * in the focus colour. Check that colour there and keep looking for any other ring.
 */
export function nothingRinged(page: Page, within: string) {
  return page.locator(within).evaluate((root) => {
    // The focus ring's colour as the page resolves it: a ring drawn as a shadow is one too.
    const probe = document.createElement('i')
    probe.style.color = 'var(--color-focus-ring)'
    document.body.append(probe)
    const focusRing = getComputedStyle(probe).color
    probe.remove()
    return [root, ...root.querySelectorAll<Element>('*')]
      .filter((node) => {
        const style = getComputedStyle(node)
        const before = getComputedStyle(node, '::before')
        const edge = ['top', 'right', 'bottom', 'left'].some(
          (side) =>
            style.getPropertyValue(`border-${side}-style`) !== 'none' &&
            Number.parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
            (!node.matches('input[type="search"]') ||
              style.getPropertyValue(`border-${side}-color`) === focusRing),
        )
        const ring = [style, before].some(
          (of) =>
            (of.outlineStyle !== 'none' && Number.parseFloat(of.outlineWidth) > 0) ||
            of.boxShadow.includes(focusRing),
        )
        return edge || ring
      })
      .map((node) => node.getAttribute('class') ?? node.tagName)
  })
}

export function extraScrollers(page: Page) {
  return page.locator('.app-nav-shell').evaluate((shell) =>
    [shell, ...shell.querySelectorAll<HTMLElement>('*')]
      .filter((node) => !node.matches('[data-nav-activity], [data-nav-spaces]'))
      .filter(
        (node) =>
          node.scrollHeight > node.clientHeight + 1 || node.scrollWidth > node.clientWidth + 1,
      )
      .filter(
        (node) =>
          ['auto', 'scroll'].includes(getComputedStyle(node).overflowY) ||
          ['auto', 'scroll'].includes(getComputedStyle(node).overflowX),
      )
      .map((node) => node.className.toString()),
  )
}
