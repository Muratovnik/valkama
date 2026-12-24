/**
 * The keyboard's place, watched in every test of the built app: when what held focus leaves the
 * page or stops being shown, focus may not stay on the page itself (DESIGN.md, «Accessibility»).
 * The suite's `test` puts the watch into each context it opens, so an action any spec performs
 * is a case of the rule, and a view that starts to drop focus fails the spec that walks it.
 *
 * The page is given three frames to put focus somewhere, by the clock the app itself draws by,
 * so a test that stops that clock stops this one too. They count from the last place that went: a
 * row that took the focus of its button may leave with the next read, a frame later. Three places are left out, as the rule
 * leaves them out: a control still on the page and disabled, which takes focus back as its wait
 * ends; focus a press on empty ground sent to the page; and a page that is itself going away.
 */
import type { BrowserContext } from '@playwright/test'

const REPORT = 'valkamaFocusLost'

/** Runs in the page, before its own scripts. */
function watchFocus(report: string) {
  const FRAMES = 3
  let held: Element | null = null
  let looking = false
  let left = FRAMES
  const onPage = () => document.activeElement === null || document.activeElement === document.body
  const shown = (node: Element) =>
    node.isConnected && node.checkVisibility({ visibilityProperty: true })
  const lost = () => held !== null && onPage() && !shown(held)
  const look = () => {
    if (!lost()) {
      looking = false
      // What is still there was left by the reader's own press, unless it only waits.
      if (held && onPage() && !held.matches(':disabled')) held = null
      return
    }
    if (left > 0) {
      left -= 1
      window.requestAnimationFrame(look)
      return
    }
    looking = false
    const [tag, classes] = [held?.localName ?? '', held?.getAttribute('class') ?? '']
    const name = held?.getAttribute('aria-label') ?? held?.textContent?.trim().slice(0, 60)
    const say = Reflect.get(window, report) as ((what: string) => Promise<void>) | undefined
    void say?.(`<${tag} class="${classes}"> «${name ?? ''}»`)
    held = null
  }
  const start = () => {
    if (looking || held === null) return
    looking = true
    left = FRAMES
    window.requestAnimationFrame(look)
  }
  document.addEventListener(
    'focusin',
    ({ target }) => {
      held = target instanceof Element ? target : null
      left = FRAMES
    },
    { capture: true },
  )
  document.addEventListener('focusout', start, { capture: true })
  new MutationObserver(() => {
    if (lost()) start()
  }).observe(document, { childList: true, subtree: true })
}

const watched = new WeakSet<BrowserContext>()

/** Watches every page of `context`, once; what they lose is added to `losses`, oldest first. */
export async function watchFocusIn(context: BrowserContext, losses: string[]): Promise<void> {
  if (watched.has(context)) return
  watched.add(context)
  await context.exposeBinding(REPORT, ({ page }, what: string) => {
    losses.push(`${what} at ${new URL(page.url()).pathname}`)
  })
  await context.addInitScript(watchFocus, REPORT)
}
