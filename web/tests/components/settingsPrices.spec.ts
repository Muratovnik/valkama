import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SettingsPrices from '@/pages/settings/components/SettingsPrices.vue'

import type { ModelPrices } from '@/shared/api/pricesApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { modelPrices, updatedPrices } from '../support/modelPrices.ts'

type Answer = { body: unknown; status?: number }
type Reply = Answer | Promise<Answer>

/** The listener's price routes; a test replaces the answer it is about. */
function serve(options: { read?: () => Reply; refresh?: () => Reply; write?: () => Reply } = {}) {
  let prices: ModelPrices = modelPrices()
  const asked: string[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = input as string
      let answer: Answer = { body: {}, status: 404 }
      if (url === '/api/security/bootstrap') answer = { body: { session_token: 'x'.repeat(64) } }
      else if (url.startsWith('/api/prices')) {
        asked.push(`${init?.method ?? 'GET'} ${url}`)
        if (url === '/api/prices') answer = (await options.read?.()) ?? { body: prices }
        else if (url === '/api/prices/refresh') {
          answer = (await options.refresh?.()) ?? { body: updatedPrices({ auto: prices.auto }) }
        } else {
          const { auto } = JSON.parse(init?.body as string) as { auto: boolean }
          const refused = await options.write?.()
          if (!refused) prices = { ...prices, auto }
          answer = refused ?? { body: prices }
        }
      }
      return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 })
    }),
  )
  return asked
}

let wrapper: VueWrapper
async function mountPrices(locale: 'en' | 'ru' = 'en') {
  wrapper = mount(SettingsPrices, {
    global: { plugins: [createPinia(), createAppI18n(locale)] },
    attachTo: document.body,
  })
  await flushPromises()
}

/** The models under each source, in the order shown, each as its row reads. */
const table = () =>
  Object.fromEntries(
    wrapper
      .findAll('[data-price-source]')
      .map((group) => [
        group.attributes('data-price-source'),
        group
          .findAll('[data-model]')
          .map((row) => row.findAll('th, td').map((cell) => cell.text().replaceAll(/\s+/g, ' '))),
      ]),
  )
const press = () => wrapper.get('.settings-prices-update')
const update = () => press().trigger('click').then(flushPromises)
const auto = () => wrapper.get('[role="switch"]')
const outcome = () => wrapper.get('[role="status"]').text()

afterEach(() => {
  wrapper.unmount()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SettingsPrices', () => {
  it('opens on the prices of the release, the models without one first', async () => {
    const asked = serve()
    await mountPrices()
    expect(Object.keys(table())).toEqual(['missing', 'release'])
    expect(table()).toEqual({
      missing: [
        ['claude-example-6 Update the prices to look for it', 'Set a price'],
        ['example-reviewer No public price', 'Set a price'],
      ],
      release: [
        ['claude-example-5', '4.00', '0.20', '20.00'],
        ['gpt-example-5', '1.75', '0.175', '14.00'],
      ],
    })
    expect(auto().attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).toContain('Not updated yet')
    // The list is not asked for by opening the tab.
    expect(asked).toEqual(['GET /api/prices'])
  })

  it('names what a press added and changed, and what a changed price was before', async () => {
    const asked = serve()
    await mountPrices()
    await update()
    expect(asked.slice(1)).toEqual(['POST /api/prices/refresh'])
    expect(outcome()).toBe('Added: claude-example-6. Changed: gpt-example-5.')
    const { litellm, missing } = table()
    expect(missing).toEqual([['example-reviewer No public price', 'Set a price']])
    expect(litellm[0]).toEqual(['claude-example-6', '3.00', '0.0125', '15.00'])
    expect(litellm[1][0]).toMatch(
      /^gpt-example-5 Since .*2030, before that 1\.75 \/ 0\.175 \/ 14\.00$/,
    )
    expect(litellm[1].slice(1)).toEqual(['1.50', '0.15', '12.00'])
  })

  it('says that nothing changed, and that a model is not in the list', async () => {
    serve({ refresh: () => ({ body: modelPrices({ checked_at: '2030-03-05T12:00:00Z' }) }) })
    await mountPrices('ru')
    await update()
    expect(outcome()).toBe('Цены не изменились.')
    expect(table().missing[0]).toEqual([
      'claude-example-6 В списке LiteLLM пока нет',
      'Указать цену',
    ])
  })

  it('takes a second press for none while the list is read', async () => {
    let answer!: (reply: Answer) => void
    const asked = serve({ refresh: () => new Promise<Answer>((resolve) => (answer = resolve)) })
    await mountPrices()
    await update()
    expect(press().text()).toBe('Updating…')
    expect(press().attributes('aria-disabled')).toBe('true')
    await update()
    expect(asked.filter((call) => call.startsWith('POST'))).toHaveLength(1)
    answer({ body: updatedPrices() })
    await flushPromises()
    expect(press().text()).toBe('Update')
  })

  it.each([
    [
      'the list did not answer',
      () => ({
        body: modelPrices({ failure: { at: '2030-03-05T12:00:00Z', reason: 'HTTP 503' } }),
      }),
      /could not be read \([^)]*\)\. The prices stay as they were\.$/,
      ['HTTP 503'],
    ],
    ['the server did not', () => ({ body: {}, status: 500 }), /^Not updated: /, []],
  ])('keeps the prices and says why when %s', async (_case, refresh, words, answers) => {
    serve({ refresh })
    await mountPrices()
    const before = table()
    await update()
    expect(wrapper.get('[role="alert"]').text()).toMatch(words)
    expect(
      wrapper.findAll('[data-part="failure-answer"] [lang="en"]').map((one) => one.text()),
    ).toEqual(answers)
    expect(outcome()).toBe('')
    expect(table()).toEqual(before)
  })

  it('updates at once when switched on, and asks for nothing when switched off', async () => {
    const asked = serve()
    await mountPrices()
    await auto().trigger('click')
    await flushPromises()
    expect(asked.slice(1)).toEqual(['PUT /api/prices/settings', 'POST /api/prices/refresh'])
    expect(auto().attributes('aria-checked')).toBe('true')
    expect(outcome()).toContain('Added: claude-example-6.')
    await auto().trigger('click')
    await flushPromises()
    expect(asked.slice(3)).toEqual(['PUT /api/prices/settings'])
    expect(auto().attributes('aria-checked')).toBe('false')
  })

  it('puts a refused switch back, says why and updates nothing', async () => {
    const asked = serve({ write: () => ({ body: {}, status: 500 }) })
    await mountPrices()
    await auto().trigger('click')
    expect(auto().attributes('aria-checked')).toBe('true')
    await flushPromises()
    expect(auto().attributes('aria-checked')).toBe('false')
    expect(wrapper.get('[role="alert"]').text()).toMatch(/^Not saved: /)
    expect(asked.some((call) => call.startsWith('POST'))).toBe(false)
  })

  it('reads again on Retry after a first read that failed', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    let fails = true
    serve({ read: () => (fails ? { body: {}, status: 500 } : { body: modelPrices() }) })
    await mountPrices()
    await vi.advanceTimersByTimeAsync(1000)
    expect(wrapper.text()).toContain('Could not read the model prices.')
    fails = false
    await wrapper.get('.settings-prices-panel button').trigger('click')
    await vi.advanceTimersByTimeAsync(1000)
    expect(Object.keys(table())).toEqual(['missing', 'release'])
  })
})
