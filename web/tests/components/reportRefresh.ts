import type { VueWrapper } from '@vue/test-utils'
import { flushPromises } from '@vue/test-utils'
import { expect, vi } from 'vitest'

import { LOADING_DELAY_MS, LOADING_MIN_SHOWN_MS } from '@/shared/ui/loadingPresence.ts'

import { deferred } from '../fixtures/workItem.ts'
import { requestUrl } from '../support/request.ts'

/** The page and the shell share the result of the same outstanding request. */
export async function checkReportRefresh(
  page: VueWrapper,
  refresh: () => Promise<boolean | null>,
  checkData: () => void,
) {
  const request = deferred<Response>()
  const fetch = vi.mocked(globalThis.fetch)
  /** The reads of the report, apart from the names of the sessions it draws. */
  const reads = () =>
    fetch.mock.calls.filter(([url]) => !requestUrl(url).startsWith('/api/planning/sessions'))
  fetch.mockClear().mockReturnValueOnce(request.promise)
  const button = page.get<HTMLButtonElement>('button[aria-label="Refresh"]')
  const readyIcon = button.get('svg').html()
  await button.trigger('click')
  await flushPromises()
  expect(button.element.disabled).toBe(true)
  button.element.click()
  const shell = refresh()
  await vi.advanceTimersByTimeAsync(LOADING_DELAY_MS)
  expect(reads()).toHaveLength(1)
  expect(reads()[0]?.[1]?.signal?.aborted).toBe(false)
  expect(button.attributes('aria-label')).toBe('Refreshing…')
  expect(button.get('svg').html()).not.toBe(readyIcon)
  checkData()
  request.resolve(new Response('{}', { status: 503 }))
  expect(await shell).toBe(false)
  await vi.advanceTimersByTimeAsync(LOADING_MIN_SHOWN_MS)
  checkData()
  expect(page.text()).toContain('Could not refresh.')
  expect(button.element.disabled).toBe(false)
  expect(button.get('svg').html()).toBe(readyIcon)
  await button.trigger('click')
  await flushPromises()
  expect(reads()).toHaveLength(2)
  expect(page.text()).not.toContain('Could not refresh.')
}
