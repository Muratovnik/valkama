import type { ModelPrice, ModelPrices } from '@/shared/api/pricesApi.ts'

/** A model at the release's price; the names and prices of these fixtures are invented. */
const modelPrice = (model: string, more: Partial<ModelPrice> = {}): ModelPrice => ({
  model,
  prices: { input: 4, cached_read: 0.2, output: 20 },
  source: 'release',
  since: null,
  before: null,
  published: true,
  ...more,
})

const unpricedModel = (model: string, more: Partial<ModelPrice> = {}) =>
  modelPrice(model, { prices: null, source: null, ...more })

/** Prices never updated: two of the release, one model without a price and one that has none. */
export const modelPrices = (more: Partial<ModelPrices> = {}): ModelPrices => ({
  auto: false,
  checked_at: null,
  failure: null,
  models: [
    modelPrice('claude-example-5'),
    unpricedModel('claude-example-6'),
    unpricedModel('example-reviewer', { published: false }),
    modelPrice('gpt-example-5', { prices: { input: 1.75, cached_read: 0.175, output: 14 } }),
  ],
  ...more,
})

/** The same after an update that found the new model and a price that changed. */
export const updatedPrices = (more: Partial<ModelPrices> = {}): ModelPrices =>
  modelPrices({
    checked_at: '2030-03-05T12:00:00Z',
    models: [
      modelPrice('claude-example-5'),
      modelPrice('claude-example-6', {
        prices: { input: 3, cached_read: 0.0125, output: 15 },
        source: 'litellm',
      }),
      unpricedModel('example-reviewer', { published: false }),
      modelPrice('gpt-example-5', {
        prices: { input: 1.5, cached_read: 0.15, output: 12 },
        source: 'litellm',
        since: '2030-03-05T12:00:00Z',
        before: { input: 1.75, cached_read: 0.175, output: 14 },
      }),
    ],
    ...more,
  })
