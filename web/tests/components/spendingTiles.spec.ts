/**
 * The period's three figures and how each moved from the period before. The oracle is the
 * requirement: time, tokens and a cost named as an estimate at API prices, with no caveat of
 * their own, which the section's «ⓘ» says once (`useSectionCaveats`); a change up, down, or
 * nothing to compare with; tokens without a price said in words and never
 * drawn as a zero cost; and the tile pressed is the measure the charts below show.
 */
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SpendingTiles from '@/pages/analytics/components/SpendingTiles.vue'
import type { Spent } from '@/pages/analytics/utils/usageFigures.ts'

import type { Measure } from '@/shared/api/analyticsAddress.ts'

import { figuresAnswer, momentAt } from '../fixtures/analytics.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

const NOW: Spent = { seconds: 5400, tokens: 1_200_000, cost: 12.5, unpriced: 0 }
const BEFORE = {
  from: momentAt(new Date(2026, 10, 2)),
  to: momentAt(new Date(2026, 10, 9)),
}

/** When the figures were read: a moment of the period they are of. */
const READ_AT = new Date(2026, 10, 11, 14, 30)

function mountTiles(
  total: Spent,
  before: Spent | null,
  measure: Measure = 'time',
  locale: 'en' | 'ru' = 'en',
) {
  return mount(SpendingTiles, {
    props: {
      usage: figuresAnswer(total, before ? { ...BEFORE, spent: before } : undefined),
      readAt: READ_AT,
      measure,
    },
    global: { plugins: [analyticsI18n(locale)] },
  })
}

const tile = (tiles: ReturnType<typeof mountTiles>, measure: Measure) => {
  const figure = tiles.get(`.tile-figure[data-measure="${measure}"]`)
  const segment = figure.element.closest('[role="radio"]')
  if (!segment) throw new Error(`no tile for ${measure}`)
  // The dates' range is set with the locale's own thin spaces; words are compared as words.
  const text = (segment.textContent ?? '').replaceAll(/\s/gu, ' ')
  return { figure: figure.text(), text, segment }
}

describe('the tiles', () => {
  it('show the agent time, the tokens and the cost as an estimate, leaving its caveat to the section', () => {
    const tiles = mountTiles(NOW, NOW)
    expect(tile(tiles, 'time').figure).toBe('1\u{A0}h\u{A0}30\u{A0}min')
    expect(tile(tiles, 'tokens').figure).toBe('1.2M')
    expect(tile(tiles, 'tokens').text).toContain('Newly processed tokens')
    expect(tile(tiles, 'cost').figure).toBe('≈\u{A0}$12.50')
    // Named as what it is; the «≈» says it is an estimate, and the section's «ⓘ» of what.
    expect(tile(tiles, 'cost').text).toMatch(/^Cost ≈/u)
    expect(tile(tiles, 'cost').text).not.toContain('not a bill')
  })

  it('say how each figure moved: up, down, or the same, against the period before', () => {
    const tiles = mountTiles(NOW, { seconds: 3600, tokens: 2_400_000, cost: 12.5, unpriced: 0 })
    expect(tile(tiles, 'time').text).toContain('↑ 50% against Nov 2 – 8')
    expect(tile(tiles, 'tokens').text).toContain('↓ 50% against Nov 2 – 8')
    expect(tile(tiles, 'cost').text).toContain('The same as Nov 2 – 8')
  })

  it('give no percentage where the period before spent nothing or was not read', () => {
    const nothingBefore = mountTiles(NOW, { seconds: 0, tokens: null, cost: null, unpriced: 0 })
    for (const measure of ['time', 'tokens', 'cost'] as const) {
      expect(tile(nothingBefore, measure).text).toContain(
        'Nothing spent in Nov 2 – 8 to compare with',
      )
      expect(tile(nothingBefore, measure).text).not.toMatch(/%/)
    }
    // Not read is not nothing spent: the words say which.
    const notRead = mountTiles(NOW, null)
    expect(tile(notRead, 'time').text).toContain('The period before was not loaded')
    expect(tile(notRead, 'time').text).not.toContain('Nothing spent')
  })

  it('compares only complete prices and gives an hourly rate only for a complete period', () => {
    const current = { ...NOW, cost: 150 }
    const earlier = { ...NOW, cost: 100 }
    const full = tile(mountTiles(current, earlier), 'cost')
    expect(full.text).toContain('50%')
    expect(full.text).toContain('$100/h, was 66.7')
    const zero = tile(mountTiles(current, { ...earlier, cost: 0 }), 'cost')
    expect(zero.text).toContain('Nothing spent in Nov 2 – 8 to compare with')
    expect(zero.text).not.toContain('%')
    const partial = tile(mountTiles(current, { ...earlier, unpriced: 1 }), 'cost')
    expect(partial.text).toContain('Partial cost for Nov 2 – 8')
    expect(partial.text).toContain('$100/h')
    expect(partial.text).not.toMatch(/%|was /u)
    const ru = tile(mountTiles(current, { ...earlier, unpriced: 1 }, 'cost', 'ru'), 'cost')
    expect(ru.text).toContain('Неполная стоимость за период 2–8 нояб.')
    expect(ru.text).not.toMatch(/%|было/u)
    for (const cost of [150, 0]) {
      const tiles = mountTiles({ ...current, cost, unpriced: 1 }, earlier)
      const now = tile(tiles, 'cost')
      expect(now.figure).toBe(cost ? '≈\u{A0}$150.00' : '≈\u{A0}$0.00')
      expect(now.text).toContain('Partial cost')
      expect(now.text).not.toMatch(/%|\/h/u)
      expect(tile(tiles, 'tokens').text).toContain('The same as Nov 2 – 8')
    }
  })

  it('give no change where a figure is absent, and say which period has none', () => {
    const SPENT = { seconds: 3600, tokens: 1000, cost: 10, unpriced: 0 }
    const UNPRICED = { seconds: 3600, tokens: null, cost: null, unpriced: 500 }
    const noneNow = mountTiles(UNPRICED, SPENT)
    expect(tile(noneNow, 'cost').text).toContain(
      'No price for this period to compare with Nov 2 – 8',
    )
    expect(tile(noneNow, 'tokens').text).toContain(
      'No tokens counted in this period to compare with Nov 2 – 8',
    )
    const noneThen = mountTiles(SPENT, UNPRICED)
    expect(tile(noneThen, 'cost').text).toContain('No price for Nov 2 – 8 to compare with')
    expect(tile(noneThen, 'tokens').text).toContain(
      'No tokens counted in Nov 2 – 8 to compare with',
    )
    expect(tile(mountTiles(UNPRICED, UNPRICED), 'cost').text).toContain(
      'No price for this period or for Nov 2 – 8',
    )
    for (const tiles of [noneNow, noneThen])
      for (const measure of ['tokens', 'cost'] as const) {
        expect(tile(tiles, measure).text).not.toMatch(/%|Nothing spent/u)
        const change = tile(tiles, measure).segment.querySelector<HTMLElement>('.tile-change')
        expect(change?.dataset.direction).toBe('absent')
      }
    // Time is always counted: the same periods still compare.
    expect(tile(noneNow, 'time').text).toContain('The same as Nov 2 – 8')
    const ru = mountTiles(UNPRICED, SPENT, 'time', 'ru')
    expect(tile(ru, 'cost').text).toContain(
      'Для этого периода нет цены, сравнить с периодом 2–8 нояб. нельзя',
    )
  })

  // Each change names the period it is compared with in the case its preposition takes.
  it('say each change in Russian in the case its words take', () => {
    const moved = mountTiles(
      NOW,
      { seconds: 3600, tokens: 2_400_000, cost: 12.5, unpriced: 0 },
      'time',
      'ru',
    )
    expect(tile(moved, 'time').text).toContain('↑ 50 % к периоду 2–8 нояб.')
    expect(tile(moved, 'tokens').text).toContain('↓ 50 % к периоду 2–8 нояб.')
    expect(tile(moved, 'cost').text).toContain('Столько же, сколько за период 2–8 нояб.')
    const nothing = mountTiles(
      NOW,
      { seconds: 0, tokens: null, cost: null, unpriced: 0 },
      'time',
      'ru',
    )
    expect(tile(nothing, 'time').text).toContain(
      'За период 2–8 нояб. ничего не потрачено, сравнивать не с чем',
    )
    const notRead = mountTiles(NOW, null, 'time', 'ru')
    expect(tile(notRead, 'time').text).toContain(
      'Предыдущий период не загружен, сравнивать не с чем',
    )
  })

  it('keeps the comparison and notes in the tile and hints only the clipped figure', () => {
    const moved = mountTiles(
      NOW,
      { seconds: 3600, tokens: 2_400_000, cost: 12.5, unpriced: 0 },
      'time',
      'ru',
    )
    expect(moved.find('.tile-body[data-tooltip]').exists()).toBe(false)
    for (const measure of ['time', 'tokens', 'cost'] as const) {
      const segment = tile(moved, measure).segment
      const clipped = segment.querySelectorAll<HTMLElement>('[data-tooltip-kind="clipped"]')
      expect(clipped).toHaveLength(1)
      const figure = segment.querySelector('.tile-figure')
      expect(clipped[0]).toBe(figure)
      expect(clipped[0].dataset.tooltip).toBe(figure?.textContent)
      // The trend and the hourly rate keep their own explanations.
      const details = segment.querySelectorAll('[data-tooltip-kind="detail"]')
      expect(details).toHaveLength(measure === 'time' ? 1 : 2)
      const wrapping = segment.querySelectorAll('.tile-change, .tile-note')
      expect(wrapping).toHaveLength(measure === 'tokens' ? 3 : 1)
      for (const text of wrapping) {
        expect(text.textContent?.trim()).not.toBe('')
        expect(text.matches('.one-line, [data-tooltip-kind]')).toBe(false)
      }
      const change = segment.querySelector('.tile-change')?.textContent ?? ''
      expect(change.replaceAll(/\s/gu, ' ')).toContain('2–8 нояб.')
      expect(change).not.toContain('..')
    }
  })

  // What a token figure counts is not obvious: the tile says it, kind by kind.
  it('say what the tokens count, by kind, and the cache reads apart from them', () => {
    const tokens = tile(mountTiles(NOW, NOW), 'tokens')
    expect(tokens.figure).toBe('1.2M')
    expect(tokens.text).toContain('Processed anew: input 600K, output 360K, cache writes 240K')
    expect(tokens.text).toContain('Cache reads: 12M')
    const parts = [...tokens.segment.querySelectorAll<HTMLElement>('[data-token-kind]')]
    expect(
      parts.map((part) => [part.dataset.tokenKind, part.textContent.trim(), part.dataset.tooltip]),
    ).toEqual([
      ['input', '600K', 'input 600K'],
      ['output', '360K', 'output 360K'],
      ['cacheWrites', '240K', 'cache writes 240K'],
    ])
    for (const part of parts) expect(part.querySelector('svg')).not.toBeNull()
    const ru = tile(mountTiles(NOW, NOW, 'time', 'ru'), 'tokens')
    expect(ru.text).toContain(
      'Обработано заново: вход 600 тыс., выход 360 тыс., запись в кэш 240 тыс.',
    )
    expect(ru.text).toContain('Чтение кэша: 12 млн')
  })

  // A period that spent nothing has a figure in every measure, and it is zero: what the words
  // for an absent figure say — no price, no tokens counted — is not true of it.
  it('show a period that spent nothing as zeros in their units, fallen from the period before', () => {
    const NOTHING = { seconds: 0, tokens: null, cost: null, unpriced: 0 }
    const tiles = mountTiles(NOTHING, { seconds: 3600, tokens: 1000, cost: 2, unpriced: 0 })
    expect(tile(tiles, 'time').figure).toBe('0\u{A0}min')
    expect(tile(tiles, 'tokens').figure).toBe('0')
    expect(tile(tiles, 'cost').figure).toBe('≈\u{A0}$0.00')
    for (const measure of ['time', 'tokens', 'cost'] as const) {
      expect(tile(tiles, measure).text).toContain('↓ 100% against Nov 2 – 8')
      expect(tile(tiles, measure).text).not.toMatch(/No time|No tokens|No price/u)
    }
    const ru = mountTiles(NOTHING, NOW, 'time', 'ru')
    expect(tile(ru, 'time').figure).toBe('0\u{A0}мин')
    expect(tile(ru, 'tokens').figure).toBe('0')
  })

  // A figure the read does not hold is named absent, and gives no change.
  it('name an absent price and absent tokens in words, with no change', () => {
    const tiles = mountTiles({ seconds: 3600, tokens: null, cost: null, unpriced: 500 }, NOW)
    expect(tile(tiles, 'tokens').figure).toBe('No tokens')
    expect(tile(tiles, 'tokens').segment.querySelector('[data-token-kind]')).toBeNull()
    expect(tile(tiles, 'cost').figure).toBe('No price')
    for (const measure of ['tokens', 'cost'] as const) {
      expect(tile(tiles, measure).text).not.toMatch(/%/u)
      const change = tile(tiles, measure).segment.querySelector<HTMLElement>('.tile-change')
      expect(change?.dataset.direction).toBe('absent')
    }
    expect(tile(tiles, 'time').figure).toBe('1\u{A0}h')
  })

  it('say tokens without a price in words, and never a zero cost', () => {
    const unpriced = mountTiles({ seconds: 60, tokens: 900, cost: null, unpriced: 57 }, null)
    const cost = tile(unpriced, 'cost')
    expect(cost.figure).toBe('No price')
    expect(cost.text).toContain('57 tokens without a price')
    expect(cost.text).not.toMatch(/\$\s*0/)
    const partly = mountTiles({ ...NOW, unpriced: 1 }, null)
    expect(tile(partly, 'cost').text).toMatch(/^Partial cost ≈/u)
    expect(tile(partly, 'cost').text).toContain(
      'Excluded from the estimate: 1 token without a price',
    )
    const russian = mountTiles({ ...NOW, unpriced: 57 }, null, 'cost', 'ru')
    expect(tile(russian, 'cost').text).toContain('В оценку не входят: 57 токенов без цены')
    expect(tile(mountTiles(NOW, null), 'cost').text).not.toContain('without a price')
  })

  it('are one choice of what the charts show: the pressed tile is the measure', async () => {
    const tiles = mountTiles(NOW, NOW, 'time')
    expect(tiles.get('[role="radiogroup"]').attributes('aria-label')).toBe('What the charts show')
    expect(tile(tiles, 'time').segment.getAttribute('aria-checked')).toBe('true')
    await tiles.get('.tile-figure[data-measure="cost"]').trigger('click')
    expect(tiles.emitted('update:measure')).toEqual([['cost']])
  })

  it('say the same in Russian', () => {
    const tiles = mountTiles(
      { seconds: 60, tokens: 900, cost: null, unpriced: 57 },
      NOW,
      'time',
      'ru',
    )
    const cost = tile(tiles, 'cost').text
    expect(cost).toMatch(/^Стоимость /u)
    expect(cost).not.toContain('не счёт')
    expect(cost).toContain('57 токенов без цены')
    expect(tile(tiles, 'time').text).toContain('↓')
  })
})

describe('the tiles across the spring change of time', () => {
  beforeEach(() => {
    vi.stubEnv('TZ', 'Europe/Berlin')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('name the period compared with by the days the read gave it', () => {
    expect(new Date(2026, 2, 23).getTimezoneOffset()).toBe(-60)
    const tiles = mount(SpendingTiles, {
      props: {
        usage: figuresAnswer(NOW, {
          from: '2026-03-23T00:00:00+02:00',
          to: '2026-03-30T00:00:00+02:00',
          spent: NOW,
        }),
        readAt: READ_AT,
        measure: 'time',
      },
      global: { plugins: [analyticsI18n()] },
    })
    expect(tile(tiles, 'time').text).toContain('The same as Mar 23 – 29')
  })
})
