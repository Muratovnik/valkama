import { onMounted, watch } from 'vue'

import { useEventListener, useIntervalFn, useMutationObserver, useThrottleFn } from '@vueuse/core'

import { reportAlertPresence } from '@/shared/api/alertsApi.ts'

const REQUEST = '[data-visible-request]'

/** A point inside the visible part avoids counting cards behind a dialog or a scroll clip. */
export function visibleQuestionIds(): string[] {
  const found = new Set<string>()
  for (const card of document.querySelectorAll<HTMLElement>(REQUEST)) {
    const box = card.getBoundingClientRect()
    const left = Math.max(0, box.left)
    const right = Math.min(window.innerWidth, box.right)
    const top = Math.max(0, box.top)
    const bottom = Math.min(window.innerHeight, box.bottom)
    if (left >= right || top >= bottom) continue
    const front = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
    if (front && card.contains(front) && card.dataset.visibleRequest)
      found.add(card.dataset.visibleRequest)
    if (found.size === 64) break
  }
  return [...found]
}

/** The listener forgets a page after 30 s, so two reports can go missing before it does. */
const HEARTBEAT_MS = 15_000

/**
 * Tell the listener what this page has in focus, so that an alert about what is
 * already on the screen stays quiet.
 *
 * It reports at once on every change and every 15 s while the page can be seen. A
 * page that goes hidden says so once, right away, because the listener would
 * otherwise go on believing it for 30 s, and then says nothing until it comes back.
 * One report travels at a time and the next carries the newest state, so a listener
 * that stops answering cannot use up the browser's connections to it. A report that
 * fails is not an error: no listener means no page to ask about.
 */
export function useAlertPresence(workItemId: () => string | null, requestsShown: () => boolean) {
  const pageId = crypto.randomUUID()
  let sending = false
  let again = false
  let saidHidden = false

  const visible = () => document.visibilityState === 'visible'

  function send(focused: boolean) {
    return reportAlertPresence({
      page_id: pageId,
      focused,
      work_item_id: workItemId(),
      hub_open: requestsShown(),
      request_ids: focused ? visibleQuestionIds() : [],
    }).catch(() => {})
  }

  function report() {
    if (sending) {
      again = true
      return
    }
    sending = true
    void send(document.hasFocus() && visible()).finally(() => {
      sending = false
      if (!again) return
      again = false
      if (visible()) report()
    })
  }

  /** The last word of a page going out of sight; it may not outlive this tick to wait its turn. */
  function sayHidden() {
    if (saidHidden) return
    saidHidden = true
    void send(false)
  }

  function onChange() {
    if (!visible()) {
      sayHidden()
      return
    }
    saidHidden = false
    report()
  }

  useIntervalFn(() => {
    if (visible()) report()
  }, HEARTBEAT_MS)
  const refreshQuestions = useThrottleFn(onChange, 200, true)
  useEventListener(document, 'scroll', refreshQuestions, { capture: true, passive: true })
  useEventListener(window, 'resize', refreshQuestions)
  useMutationObserver(
    () => document.body,
    (records) => {
      if (
        records.some(
          (record) =>
            record.type === 'attributes' ||
            [...record.addedNodes, ...record.removedNodes].some(
              (node) =>
                node instanceof Element && (node.matches(REQUEST) || node.querySelector(REQUEST)),
            ),
        )
      )
        void refreshQuestions()
    },
    { childList: true, subtree: true, attributes: true, attributeFilter: ['data-visible-request'] },
  )
  useEventListener(window, 'focus', onChange)
  useEventListener(window, 'blur', onChange)
  useEventListener(document, 'visibilitychange', onChange)
  // A window can close without going hidden first, focused to the end.
  useEventListener(window, 'pagehide', sayHidden)
  watch([workItemId, requestsShown], onChange)
  onMounted(() => {
    if (visible()) report()
  })
}
