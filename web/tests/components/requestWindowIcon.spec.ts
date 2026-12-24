import { effectScope, nextTick, ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useWindowIcon } from '@/app/composables/requestWindowIcon.ts'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'

const PLAIN = '/favicon.svg'
const waiting = (value: number, incomplete = false): PendingCount => ({ value, incomplete })
const icon = () => document.querySelector('link[rel="icon"]')?.getAttribute('href') ?? ''
/** The number drawn on the icon, or null where it is the plain mark. */
const drawn = () => {
  if (icon() === PLAIN) return null
  const svg = decodeURIComponent(icon().replace('data:image/svg+xml,', ''))
  const read = new DOMParser().parseFromString(svg, 'image/svg+xml')
  expect(read.querySelector('path')).not.toBeNull()
  return read.querySelector('text')?.textContent
}
const answer = () =>
  new Response('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>\n')

let scope = effectScope()
beforeEach(() => {
  scope = effectScope()
  document.head.innerHTML = `<link rel="icon" href="${PLAIN}">`
})
afterEach(() => {
  scope.stop()
  document.head.innerHTML = ''
  vi.unstubAllGlobals()
})

it('draws what the title counts on the mark, and gives the plain mark back when nothing waits', async () => {
  const read = vi.fn(async () => answer())
  vi.stubGlobal('fetch', read)
  const count = ref<PendingCount | null>(null)
  scope.run(() => useWindowIcon(count))
  await flushPromises()
  expect(drawn()).toBeNull()
  expect(read).not.toHaveBeenCalled()
  for (const [next, sign] of [
    [waiting(3), '3'],
    [waiting(3, true), '3+'],
    [waiting(9), '9'],
    [waiting(10), '9+'],
    ['unknown', '?'],
    [waiting(0), null],
    [waiting(1), '1'],
  ] as const) {
    count.value = next
    await flushPromises()
    expect(drawn()).toBe(sign)
  }
  expect(read).toHaveBeenCalledOnce()
  scope.stop()
  expect(drawn()).toBeNull()
})

it('draws no number that was answered while the mark was being read', async () => {
  const arrivals: ((read: Response) => void)[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>((resolve) => arrivals.push(resolve))),
  )
  const count = ref<PendingCount | null>(waiting(1))
  scope.run(() => useWindowIcon(count))
  count.value = waiting(0)
  await nextTick()
  expect(arrivals).toHaveLength(1)
  for (const arrive of arrivals) arrive(answer())
  await flushPromises()
  expect(drawn()).toBeNull()
})

it('keeps the plain mark when the drawing cannot be read, and reads it again for the next number', async () => {
  const read = vi.fn(async () => new Response('', { status: 503 }))
  vi.stubGlobal('fetch', read)
  const count = ref<PendingCount | null>(waiting(1))
  scope.run(() => useWindowIcon(count))
  await flushPromises()
  expect(drawn()).toBeNull()
  read.mockResolvedValue(answer())
  count.value = waiting(2)
  await flushPromises()
  expect(drawn()).toBe('2')
})
