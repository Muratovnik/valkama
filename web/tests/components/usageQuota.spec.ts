/**
 * The sessions and the weekly quota in the head of an item's Agents tab. The oracle is the
 * connection contract («How much work an item took»): `sessions` counts every session that spent
 * on the work or wrote to it, which can be more than the card lists; `quota` gives one line per
 * account and week, the latest first, whose percent is the item's share of that week times the
 * week's spent percent, assumed in proportion to the API price and leaning high, never added up
 * across weeks; and the part of the cost on no account that can be shown.
 */
import { flushPromises } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import { validateItemUsageAnswer } from '@/shared/api/planningUsageApi.ts'

import { richUsage, usageAnswer } from '../fixtures/usage.ts'
import { mountSummary } from './usageSummaryHost.ts'

const week = (seat: string, ends: string, share: number | null, used: number | null) => ({
  account: { organization: 'org-alpha-0000', account_uuid: 'acct-beta-11111111' },
  seat,
  week_ends_at: ends,
  share,
  week_used_percent: used,
  percent: share === null || used === null ? null : Math.round(share * used * 100) / 100,
})

// Through the contract, so a week the server could not send fails here and not on the card.
const usage = validateItemUsageAnswer(
  usageAnswer(
    richUsage({
      sessions: 3,
      quota: {
        weeks: [
          week('week:2030-03-11T09:00Z', '2030-03-11T09:00:00Z', 0.25, 40),
          week('week:2030-03-04T09:00Z', '2030-03-04T09:00:00Z', 0.5, null),
          week('week:2030-02-25T09:00Z', '2030-02-25T09:00:00Z', null, 10),
        ],
        unknown_share: 0.1,
      },
    }),
  ),
)

const weeks = () =>
  [...document.querySelectorAll<HTMLElement>('[data-week]')].map((line) => {
    const percent = line.querySelector<HTMLElement>('[data-part="percent"]')
    return [percent?.textContent.trim(), percent?.getAttribute('aria-description')]
  })

describe('the sessions and the quota of an item’s work', () => {
  it('states that a tree’s session total covers the item and its contents', async () => {
    mountSummary({ ...usage, scope: 'tree' })
    await flushPromises()
    const figure = [...document.querySelectorAll('.work-usage-figure')].find((one) =>
      one.textContent.startsWith('Sessions'),
    )
    expect(figure?.textContent).toContain('Sessions in this item and its contents 3')
    expect(figure?.textContent).toContain('The list shows runs on the item itself.')
  })

  it('counts the sessions, saying they can be more than the card lists', async () => {
    mountSummary(usage)
    await flushPromises()
    const figure = [...document.querySelectorAll('.work-usage-figure')].find((one) =>
      one.textContent.startsWith('Sessions'),
    )
    // The figure, then its why, which a finger reaches by a press.
    expect(figure?.textContent.replaceAll(/\s+/gu, ' ').trim()).toBe(
      'Sessions 3' +
        'Every session that spent on the work or wrote to it, each once. Sessions that only ' +
        'spent on it count too, so this can be more than the sessions the card lists.',
    )
  })

  it('gives each account’s week its percent and why, the latest first, with no total', async () => {
    mountSummary(usage)
    await flushPromises()
    expect(weeks()).toEqual([
      [
        '≈\u{A0}10% of the weekly quota',
        'Its share of the account’s cost in that quota week, 25%, times the 40% of the quota spent.',
      ],
      ['—', 'No reading of this quota week says how much of it is spent.'],
      ['—', 'The account’s work in that quota week had no cost.'],
    ])
    const text = document.body.textContent
    const hint = document.querySelector('.usage-quota-caption')
    expect(hint?.textContent).toContain('Assumes a quota is spent in proportion to the API price')
    expect(text).toContain('Weekly quota')
    expect(document.querySelector('[data-part="unknown"]')?.textContent.trim()).toBe(
      '≈\u{A0}10% of the cost has no identified account.',
    )
  })

  it('says it in Russian', async () => {
    mountSummary(usage, { locale: 'ru' })
    await flushPromises()
    expect(weeks()[0]?.[0]).toBe('≈\u{A0}10\u{A0}% недельной квоты')
  })

  it('keeps tiny nonzero shares and distinguishes overspending from a full week', async () => {
    const sample = [0, 0.01, 0.1, 99.99, 100, 100.01, 120.5].map((used, index) =>
      week(`week:2030-0${9 - index}-11T09:00Z`, `2030-0${9 - index}-11T09:00:00Z`, 1, used),
    )
    sample.push(week('week:2030-03-04T09:00Z', '2030-03-04T09:00:00Z', 0.0001, 10))
    mountSummary(
      validateItemUsageAnswer(
        usageAnswer(
          richUsage({
            quota: { weeks: sample, unknown_share: 0.0001 },
          }),
        ),
      ),
    )
    await flushPromises()
    expect(weeks().map(([text]) => text?.replaceAll(/\s+/gu, ' '))).toEqual([
      '≈ 0% of the weekly quota',
      '< 0.1% of the weekly quota',
      '≈ 0.1% of the weekly quota',
      '> 99.9% of the weekly quota',
      '≈ 100% of the weekly quota',
      '> 100% of the weekly quota',
      '≈ 120.5% of the weekly quota',
      '< 0.1% of the weekly quota',
    ])
    expect(
      document.querySelector('[data-part="unknown"]')?.textContent.replaceAll(/\s+/gu, ' '),
    ).toBe('< 0.1% of the cost has no identified account.')
  })

  it('draws no quota for work on no week', async () => {
    mountSummary(richUsage({ sessions: 1 }))
    await flushPromises()
    expect(document.querySelectorAll('[data-week]')).toHaveLength(0)
    expect(document.body.textContent).not.toContain('Weekly quota')
  })
})
