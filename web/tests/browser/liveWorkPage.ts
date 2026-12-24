/**
 * The conversations of the left panel in the browser: an `EventSource` that counts what a tab
 * opens and delivers `event: live` frames as the server does, the pin's route, and the panel's
 * rows as the specs read them.
 *
 * The server sends a stream the current frame when it opens and every later one to each
 * stream that is open. Here the current frame is the last one a spec delivered or the pin
 * answered with; until a spec delivers one there is none, as if the server had not yet
 * computed it, so a spec decides when the first frame lands. A tab briefly holds two
 * streams at its start, and the shell closes its own once the space's stream has delivered:
 * a frame sent at open is what ends that, as it does against the server.
 *
 * Installed after the backend, whose stream of an empty frame it replaces.
 */
import type { Locator, Page } from '@playwright/test'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'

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

/** The bar over the page on a phone, whose button opens the conversations in a panel. */
export const conversationsButton = (page: Page) =>
  page.locator('[data-navigation]').getByRole('button', { name: /^(?:Conversations|Беседы),/u })

/** The conversations as the panel of the left lists them, or as they stand over the page. */
export const conversationList = (page: Page) => page.locator('[data-nav-conversations]')
export const conversationSheet = (page: Page) =>
  page.getByRole('dialog', { name: /^(?:Conversations|Беседы)$/u })

/** A conversation's row, by its session. */
export const sessionRow = (page: Page, session: string) =>
  page.locator(`[data-nav-conversation="session:${session}"]`)

/** The row of a task no session is behind, by its reference. */
export const taskRow = (page: Page, reference: string) =>
  page.locator(`[data-nav-conversation="item:${reference}"]`)

/** What opens a row: a conversation by a press, a task on its own by a link to its card. */
export const rowName = (row: Locator, title: string) =>
  row
    .getByRole('button', { name: title, exact: true })
    .or(row.getByRole('link', { name: title, exact: true }))

/** Everything else a row offers stands in its one menu. */
export async function openRowMenu(row: Locator) {
  await row
    .getByRole('button', { name: /^(?:What to do with the conversation|Действия с беседой)$/u })
    .click()
  return row.page().getByRole('menu')
}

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

/**
 * Everything in the left panel that scrolls, and whether it holds both sections: the panel scrolls
 * as a whole, so the one scroller there is holds them.
 */
export const panelScrollers = (page: Page) =>
  page.locator('[data-navigation]').evaluate((shell) =>
    [shell, ...shell.querySelectorAll('*')]
      .filter((node) => {
        const { overflowX, overflowY } = getComputedStyle(node)
        const along = node.scrollHeight > node.clientHeight + 1
        const across = node.scrollWidth > node.clientWidth + 1
        return (
          (along && ['auto', 'scroll'].includes(overflowY)) ||
          (across && ['auto', 'scroll'].includes(overflowX))
        )
      })
      .map((node) => ({
        across: node.scrollWidth - node.clientWidth,
        holdsBoth: Boolean(
          node.querySelector('[data-nav-spaces]') && node.querySelector('[data-nav-conversations]'),
        ),
      })),
  )
