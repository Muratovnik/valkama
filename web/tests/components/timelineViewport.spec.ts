import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import { i18n } from '@/shared/i18n/index.ts'
import TimelineTracks from '@/shared/ui/TimelineTracks.vue'

import { dayTracks, doneAt, scope } from '../browser/timelineFixtures.ts'

vi.mock('@vueuse/core', async (original) => ({
  ...(await original<typeof import('@vueuse/core')>()),
  useElementSize: () => ({ width: { value: 600 }, height: { value: 40 } }),
}))

function timeline() {
  const moment = (scope.start + scope.end) / 2
  return mount(TimelineTracks, {
    props: { label: 'Timeline', tracks: dayTracks('en'), scope, now: doneAt, moment, idle: [] },
    global: { plugins: [i18n] },
  })
}

describe('the visible interval of a timeline', () => {
  it('keeps a linked instant at the centre when zooming around the centre', async () => {
    const page = timeline()
    const marker = () => page.get<HTMLElement>('[data-part="chosen-moment"]').element
    expect(marker().style.insetInlineStart).toBe('300px')
    await page.get('[data-zoom="in"]').trigger('click')
    expect(marker().style.insetInlineStart).toBe('300px')
    page.unmount()
  })

  it('tells the part it comes to, for its own marks to be read, and nothing for the whole', async () => {
    const page = timeline()
    await page.get('[data-zoom="in"]').trigger('click')
    const [part] = page.emitted<[{ end: number; start: number } | null]>('look')?.at(-1) ?? []
    expect(part?.start).toBeGreaterThan(scope.start)
    expect(part?.end).toBeLessThan(scope.end)
    await page.get('[data-zoom="whole"]').trigger('click')
    expect(page.emitted('look')?.at(-1)).toEqual([null])
    page.unmount()
  })

  it('leaves out the agents idle in the part once it stands still, and says how many', async () => {
    vi.useFakeTimers()
    const page = timeline()
    const rows = () => page.findAll('tr[data-kind="track"]')
    const note = () => page.find('[data-note="idle-tracks"]')
    const all = rows().length
    const closer = () => page.get('[data-zoom="in"]').trigger('click')
    await closer()
    await closer()
    await closer()
    expect(rows()).toHaveLength(all)
    expect(note().exists()).toBe(false)
    await vi.advanceTimersByTimeAsync(400)
    expect(rows().length).toBeLessThan(all)
    expect(note().text()).toMatch(/^\d more agents? did no work in this part\.$/u)
    await page.get('[data-zoom="whole"]').trigger('click')
    expect(rows()).toHaveLength(all)
    expect(note().exists()).toBe(false)
    page.unmount()
    vi.useRealTimers()
  })

  it('names the colours over the rows they are drawn in', () => {
    const page = timeline()
    const legend = page.get('.timeline-legend').element
    const rows = page.get('.timeline-rows').element
    expect(legend.compareDocumentPosition(rows)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    page.unmount()
  })

  it('follows new work only after zooming back out to the whole scope', async () => {
    const page = timeline()
    const whole = () => page.get<HTMLButtonElement>('[data-zoom="whole"]').element.disabled
    await page.get('[data-zoom="in"]').trigger('click')
    await page.setProps({ scope: { ...scope, end: scope.end + 60_000 } })
    expect(whole()).toBe(false)
    await page.get('[data-zoom="out"]').trigger('click')
    expect(whole()).toBe(false)
    await page.get('[data-zoom="out"]').trigger('click')
    expect(whole()).toBe(true)
    await page.setProps({ scope: { ...scope, end: scope.end + 120_000 } })
    expect(whole()).toBe(true)
    page.unmount()
  })
})
