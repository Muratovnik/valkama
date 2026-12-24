import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SettingsPrices from '@/pages/settings/components/SettingsPrices.vue'

import type { ModelPrices, OwnPriceWrite } from '@/shared/api/pricesApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { modelPrices, ownPrice, tokenPrices } from '../support/modelPrices.ts'

/**
 * The owner's own prices in Settings: whose price is in force, what a form sends and what keeps
 * it from being sent. The rules are those the server states (`own_prices.py`).
 */
type Change = { price: OwnPriceWrite | null; replaces: { model: string; since: string } | null }

function serve(prices: ModelPrices, refusal?: { body: unknown; status: number }) {
  const changes: Change[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>((input, init) => {
      let body: unknown = prices
      let status = 200
      if (input === '/api/security/bootstrap') body = { session_token: 'x'.repeat(64) }
      else if (input === '/api/prices/own') {
        changes.push(JSON.parse(init?.body as string) as Change)
        if (refusal) ({ status, body } = refusal)
      }
      return Promise.resolve(new Response(JSON.stringify(body), { status }))
    }),
  )
  return changes
}

let wrapper: VueWrapper
async function open(prices: ModelPrices, locale: 'en' | 'ru' = 'en') {
  wrapper = mount(SettingsPrices, {
    global: { plugins: [createPinia(), createAppI18n(locale)] },
    attachTo: document.body,
  })
  await flushPromises()
  return prices
}

const texts = (group: string) =>
  wrapper
    .findAll(`[data-price-source="${group}"] [data-model]`)
    .map((row) => row.text().replaceAll(/\s+/gu, ' '))

const ownWords = () => wrapper.get('[data-price-source="own"]').text()

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]')
/** The field a label names, in the first set of prices or anywhere in the form. */
function field(label: string, tier = '') {
  const within = tier ? dialog()?.querySelector(`[data-tier="${tier}"]`) : dialog()
  const named = [...(within?.querySelectorAll('label') ?? [])].find(
    (one) => one.textContent?.trim() === label,
  )
  const id = CSS.escape(named?.htmlFor ?? '')
  const control = document.querySelector<HTMLInputElement>(`#${id}`)
  if (!control) throw new Error(`no field ${label}`)
  return control
}
async function type(label: string, value: string, tier = '') {
  const control = field(label, tier)
  control.value = value
  control.dispatchEvent(new Event('input', { bubbles: true }))
  await flushPromises()
}
async function press(name: string) {
  const button = [...document.querySelectorAll('button')].find(
    (one) => (one.getAttribute('aria-label') ?? one.textContent)?.trim() === name,
  )
  if (!button) throw new Error(`no button ${name}`)
  button.click()
  await flushPromises()
}
async function submit() {
  dialog()
    ?.querySelector('form')
    ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await flushPromises()
}
const said = (label: string, tier = '') =>
  (field(label, tier).getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.querySelector(`#${CSS.escape(id)}`)?.textContent?.trim() ?? '')
    .join(' ')
const midnight = (year: number, month: number, day: number) =>
  new Date(year, month - 1, day).toISOString().replace('.000Z', 'Z')

afterEach(() => {
  wrapper.unmount()
  document.body.innerHTML = ''
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the owner’s own prices in Settings', () => {
  it('says whose price is in force and what it stands over', async () => {
    const [first, ...rest] = modelPrices().models
    const prices = modelPrices({
      models: [{ ...first, prices: tokenPrices(2, 0.1, 10), source: 'own' }, ...rest],
      own: [
        ownPrice(),
        ownPrice({
          model: 'gpt-example-5',
          since: midnight(2030, 5, 1),
          until: midnight(2030, 6, 1),
          state: 'planned',
          kept: 2,
        }),
      ],
      unnamed: true,
    })
    serve(prices)
    await open(prices)
    const own = ownWords()
    const [mine, planned] = [own.slice(0, own.indexOf('gpt')), own.slice(own.indexOf('gpt'))]
    expect(mine).toMatch(/Since March 1, 2030\s*Release price: 4\.00 \/ 0\.20/u)
    expect(planned).toMatch(/May 1, 2030 to May 31, 2030\s*Not in force yet/u)
    expect(planned).toContain('2 runs keep their former cost')
    // Its own price in force, the model is not told of twice; the planned one changes nothing yet.
    expect(texts('release')).toEqual(['gpt-example-5 1.750.17514.00'])
    // No model is not a model without a price, and neither reads as nothing.
    expect(texts('missing').at(-1)).toMatch(/^Requests with no model name The client did not/u)
    expect(texts('missing').join(' ')).not.toMatch(/\b0/u)
  })

  it('starts from the prices a model has and sends the days in the reader’s own time', async () => {
    const prices = modelPrices()
    const changes = serve(prices)
    await open(prices)
    await press('Set a price for claude-example-6')
    await type('First day', '2030-03-04')
    await type('Last day', '2030-03-31')
    await type('Input', '2,5')
    await type('Cache read', '0')
    await type('Output', '12.5')
    await submit()
    expect(changes).toEqual([
      {
        price: {
          model: 'claude-example-6',
          since: midnight(2030, 3, 4),
          until: midnight(2030, 4, 1),
          prices: tokenPrices(2.5, 0, 12.5),
          long: null,
        },
        replaces: null,
      },
    ])
    expect(dialog()).toBeNull()
  })

  it('says at each field what is wrong, sends nothing and goes to the first', async () => {
    const prices = modelPrices({ own: [ownPrice({ model: 'claude-example-6' })] })
    const changes = serve(prices)
    await open(prices)
    await press('Add a price')
    await submit()
    expect(dialog()?.textContent).toContain('Choose a model')
    expect(said('Input')).toContain('Set a price')
    expect(said('Cache write for 1 h')).not.toContain('Set a price')
    expect(document.activeElement?.getAttribute('aria-invalid')).toBe('true')
    await press('Cancel')
    await press('Set a price for claude-example-6')
    await type('Input', '-1')
    await type('Output', 'ten')
    await type('First day', '2030-03-01')
    await submit()
    expect(said('Input')).toContain('A price cannot be below zero')
    expect(said('Output')).toContain('A number, such as 2.5')
    expect(said('First day')).toContain('You already have a price for these days')
    await type('Last day', '2030-02-01')
    expect(said('Last day')).toContain('The last day is before the first')
    expect(changes).toEqual([])
  })

  it('fills a changed price in, its long requests too, and takes it away once asked', async () => {
    const own = ownPrice({ long: { above: 200_000, prices: tokenPrices(4, 0.2, 15) } })
    const prices = modelPrices({ own: [own] })
    const changes = serve(prices)
    await open(prices, 'ru')
    await press('Изменить цену claude-example-5')
    expect(field('Чтение кэша', 'prices').value).toBe('0,1')
    expect(field('Выход', 'long').value).toBe('15')
    expect(field('Запрос длинный, если токенов больше').value).toBe('200000')
    // A phone's keyboard of digits alone has no comma to type a price with.
    expect(field('Чтение кэша', 'prices').getAttribute('inputmode')).toBe('decimal')
    expect(field('Запрос длинный, если токенов больше').getAttribute('inputmode')).toBe('numeric')
    await press('Убрать цену')
    expect(changes).toEqual([])
    await press('Убрать')
    expect(changes).toEqual([
      { price: null, replaces: { model: 'claude-example-5', since: own.since } },
    ])
  })

  it('keeps the form and says at the field what the server refused', async () => {
    const prices = modelPrices({ own: [ownPrice()] })
    serve(prices, {
      status: 400,
      body: {
        error: {
          code: 'own_price_refused',
          message: 'since: overlap',
          field: 'since',
          problem: 'overlap',
          about: '2030-03-02T00:00:00Z',
        },
      },
    })
    await open(prices)
    await press('Change the price of claude-example-5')
    await submit()
    expect(said('First day')).toContain('You already have a price for these days')
  })

  it('reads again until the requests are recounted', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    const prices = modelPrices({ own: [ownPrice({ recounting: true })] })
    serve(prices)
    await open(prices)
    expect(ownWords()).toContain('Requests are being recounted')
    prices.own = [ownPrice()]
    await vi.advanceTimersByTimeAsync(5000)
    await flushPromises()
    expect(ownWords()).not.toContain('recounted')
    const reads = vi.mocked(fetch).mock.calls.length
    await vi.advanceTimersByTimeAsync(20_000)
    expect(vi.mocked(fetch).mock.calls).toHaveLength(reads)
  })
})
