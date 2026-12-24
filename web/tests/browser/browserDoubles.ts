import type { Page } from '@playwright/test'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

export interface BackendFixture {
  customSpace: boolean
  boardItems?: () => readonly WorkItemBrief[]
}

const installedPages = new WeakMap<Page, BackendFixture>()

/** Call once the platform backend fixture has finished installing its routes. */
export function markBackendInstalled(page: Page, fixture: BackendFixture) {
  installedPages.set(page, fixture)
}

/** Check fixture setup before navigation can turn a missing backend into a locator timeout. */
export function requireBackend(page: Page, helper: string) {
  const fixture = installedPages.get(page)
  if (!fixture) throw new Error(`${helper} requires installBackend(page) first`)
  return fixture
}

/** The live-work frame of a store where nobody works, as the server sends it. */
const NOBODY_AT_WORK: LiveFrame = { spaces: [], elsewhere: [] }

/**
 * The page's streams and its `window.open`. A stream is sent the frame of a store where nobody
 * works as it opens, since the server sends the current frame then, and nothing after it; a spec
 * that needs a frame of its own puts its stream in this one's place (`installLiveStreams`).
 */
export async function installBrowserDoubles(page: Page): Promise<void> {
  await page.addInitScript((quietFrame) => {
    class QuietEventSource extends EventTarget {
      readonly url: string
      readonly readyState = 1
      readonly withCredentials = false
      onopen: ((event: Event) => void) | null = null
      onmessage: ((event: MessageEvent) => void) | null = null
      onerror: ((event: Event) => void) | null = null
      private closed = false
      constructor(url: string | URL) {
        super()
        this.url = String(url)
        setTimeout(() => {
          if (this.closed) return
          this.onopen?.(new Event('open'))
          this.dispatchEvent(new MessageEvent('live', { data: quietFrame }))
        }, 0)
      }
      close() {
        this.closed = true
        ;(window as unknown as { __closedStreams: string[] }).__closedStreams ??= []
        ;(window as unknown as { __closedStreams: string[] }).__closedStreams.push(this.url)
      }
    }
    Object.defineProperty(window, 'EventSource', { configurable: true, value: QuietEventSource })
    Object.defineProperty(window, 'open', {
      configurable: true,
      value: (uri: string) => {
        ;(window as unknown as { __opened: string[] }).__opened ??= []
        ;(window as unknown as { __opened: string[] }).__opened.push(uri)
        return window
      },
    })
  }, JSON.stringify(NOBODY_AT_WORK))
}
