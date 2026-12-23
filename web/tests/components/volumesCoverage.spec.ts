/**
 * What the Volumes page says of what its read covers, against a double of the server's read
 * (`volumesDouble`). The oracle is DESIGN.md «Volumes» and the read's contract
 * (`docs/connection-contract.md`): a source the read could not reach is said over the numbers in
 * the words and with the reason the questions section gives it (`coverage`), and an incomplete
 * read with no work shows its zeros under them rather than «No work matches these filters»;
 * while a store attached beside the main one holds work (`attached_work`), one line over the
 * goals says the sections under the numbers count the main store's spaces alone, and with no
 * such store nothing is said.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { goalRow, volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import type { VolumesInput } from '../support/volumesDouble.ts'
import { forgetShell, GLOBAL, mountPage } from './volumesPageHost.ts'
import type { Page } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  forgetShell()
})

/**
 * A store attached beside the main one, which the read could not open, and a space only a
 * set-aside file holds, one that carries a store the read takes from another file.
 */
const SKIPPED = [
  {
    space_ref: { data_scope_id: '00000000-0000-4000-8000-0000000000bb', space_key: 'BETA' },
    reason: 'store_unreadable',
  },
  {
    space_ref: { data_scope_id: '00000000-0000-4000-8000-0000000000cc', space_key: 'GAMMA' },
    reason: 'store_ambiguous',
  },
]

const WORDS = {
  en: {
    incomplete: 'Results are incomplete. Some sources are unavailable.',
    sources: [
      'BETA: Store could not be opened',
      'GAMMA: Only in a set-aside file; another file with the same store is read instead',
    ],
    ownStore:
      'Goals, work outside goals, the flow and the estimates count the main store’s spaces only.',
  },
  ru: {
    incomplete: 'Результаты неполные. Некоторые источники недоступны.',
    sources: [
      'BETA: Хранилище не открылось',
      'GAMMA: Только в отложенном файле; вместо него читается другой файл того же хранилища',
    ],
    ownStore:
      'Цели, работа вне целей, поток и оценки считают только пространства основного хранилища.',
  },
} as const

function mountTop(input: VolumesInput, locale: 'en' | 'ru' = 'en') {
  const answer = volumesAnswer({
    space: null,
    categories: { ready: 2 },
    goals: [goalRow({ reference: 'MAIN-10', total: 2 })],
    ...input,
  })
  return mountPage(
    volumesDouble(() => answer),
    GLOBAL,
    { locale },
  )
}

/** Whether `first` stands before `second` in the page. */
function before(first: Element, second: Element): boolean {
  return Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING)
}

const notes = (page: Page, kind: string) => page.findAll(`[data-coverage-note="${kind}"]`)

describe('a scope with no work in the snapshot or closed in the period', () => {
  it('says there is no work when every measure is zero', async () => {
    const page = mountPage(
      volumesDouble(() => volumesAnswer()),
      undefined,
      { state: { period: 'custom', from: '2000-01-01', to: '2000-01-02' } },
    )
    await flushPromises()
    expect(page.text()).toContain('Change the filters or date range.')
    expect(page.text()).toContain('No work matches these filters')
    expect(page.find('[data-number]').exists()).toBe(false)
  })

  it.each(['created', 'closed', 'decisions', 'commits'] as const)(
    'shows the selected period’s %s even with no current work',
    async (measure) => {
      const answer = volumesAnswer()
      const { flow } = answer.volumes
      flow.days[0][measure] = 1
      flow.totals[measure] = 1
      const page = mountPage(volumesDouble(() => answer))
      await flushPromises()
      const total = page.get(`[data-measure="${measure}"] dd`)
      expect(total.isVisible()).toBe(true)
      expect(total.text()).toBe('1')
    },
  )

  it('keeps the forecast separate from recent counts', async () => {
    const answer = volumesAnswer()
    const { pace } = answer.volumes.flow
    pace.open = 5
    pace.recent = { days: 7, created: 3, closed: 2, trend: 'growing' }
    const series = [{ day: '2020-03-01', created: 4, closed: 0, total: 4, closed_total: 0 }]
    const flow = { ...answer.volumes.flow, pace: { ...pace, series } }
    const page = mountPage(
      volumesDouble(() => ({ ...answer, volumes: { ...answer.volumes, flow } })),
    )
    await flushPromises()
    const lines = page.get('[data-region="pace"]').findAll('p')
    expect(lines).toHaveLength(2)
    expect(lines[0]?.text()).toContain('−2 tasks closed')
    expect(lines[1]?.text()).toContain('New work arrives faster')
  })

  it('shows recent movement outside the selected period', async () => {
    const answer = volumesAnswer()
    answer.volumes.flow.pace.recent = { days: 7, created: 0, closed: 2, trend: 'converging' }
    const page = mountPage(volumesDouble(() => answer))
    await flushPromises()
    const pace = page.get('[data-region="pace"]')
    expect(pace.isVisible()).toBe(true)
    expect(pace.text()).toContain('−2 tasks closed')
  })
})

describe('what the top of the Volumes page covers', () => {
  for (const locale of ['en', 'ru'] as const) {
    it(`says over the numbers that a source was not read, and which, in ${locale}`, async () => {
      const page = mountTop({ skipped: SKIPPED }, locale)
      await flushPromises()
      const incomplete = notes(page, 'incomplete')
      const sources = notes(page, 'source')
      expect(incomplete).toHaveLength(1)
      expect(incomplete[0]?.text()).toBe(WORDS[locale].incomplete)
      expect(sources.map((line) => line.text())).toEqual(WORDS[locale].sources)
      // Over the numbers, which count without the source.
      expect(
        before(
          page.get('[data-coverage-note="source"]').element,
          page.get('[data-number="triage"]').element,
        ),
      ).toBe(true)
    })
  }

  it('says nothing of it while every source was read', async () => {
    const page = mountTop({})
    await flushPromises()
    expect(page.find('[data-number="ready"]').exists()).toBe(true)
    expect(page.findAll('[data-coverage-note]')).toHaveLength(0)
  })

  it('shows the zeros of an incomplete read with no work under the words, not «no work»', async () => {
    const page = mountTop({ skipped: SKIPPED, categories: {}, goals: [] })
    await flushPromises()
    expect(notes(page, 'incomplete')).toHaveLength(1)
    expect(page.get('[data-number="ready"] [data-part="figure"]').text()).toBe('0')
    expect(page.text()).not.toContain('No work matches these filters')
  })
})

describe('the line over the sections that count the main store alone', () => {
  for (const locale of ['en', 'ru'] as const) {
    it(`stands between the numbers and the goals while an attached store holds work, in ${locale}`, async () => {
      const page = mountTop({ attachedWork: true }, locale)
      await flushPromises()
      const lines = page.findAll('[data-volumes-note="own-store"]')
      expect(lines).toHaveLength(1)
      expect(lines[0]?.text()).toBe(WORDS[locale].ownStore)
      const line = page.get('[data-volumes-note="own-store"]').element
      expect(before(page.get('[data-number="commits"]').element, line)).toBe(true)
      expect(before(line, page.get('tr[data-reference="MAIN-10"]').element)).toBe(true)
    })
  }

  it('is not there when no attached store holds work', async () => {
    const page = mountTop({ attachedWork: false })
    await flushPromises()
    expect(page.find('tr[data-reference="MAIN-10"]').exists()).toBe(true)
    expect(page.findAll('[data-volumes-note="own-store"]')).toHaveLength(0)
  })
})
