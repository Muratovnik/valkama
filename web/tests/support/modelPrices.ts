import type { ModelPrice, ModelPrices, OwnPrice, TokenPrices } from '@/shared/api/pricesApi.ts'

export const tokenPrices = (
  input: number,
  cached_read: number,
  output: number,
  more: Partial<TokenPrices> = {},
): TokenPrices => ({
  input,
  cached_read,
  cache_write_5m: null,
  cache_write_1h: null,
  output,
  ...more,
})

/** A model at the release's price; the names and prices of these fixtures are invented. */
const modelPrice = (model: string, more: Partial<ModelPrice> = {}): ModelPrice => ({
  model,
  prices: tokenPrices(4, 0.2, 20, { cache_write_5m: 5, cache_write_1h: 8 }),
  long: null,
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
    modelPrice('gpt-example-5', { prices: tokenPrices(1.75, 0.175, 14) }),
  ],
  unnamed: false,
  own: [],
  own_readable: true,
  known: ['claude-example-5', 'claude-example-6', 'example-reviewer', 'gpt-example-5'],
  ...more,
})

/** A price of the owner's own, in force since a day over the release's. */
export const ownPrice = (more: Partial<OwnPrice> = {}): OwnPrice => ({
  model: 'claude-example-5',
  prices: tokenPrices(2, 0.1, 10, { cache_write_5m: 2.5, cache_write_1h: 4 }),
  long: null,
  since: new Date(2030, 2, 1).toISOString().replace('.000Z', 'Z'),
  until: null,
  state: 'in_force',
  instead: { source: 'release', prices: tokenPrices(4, 0.2, 20) },
  recounting: false,
  kept: 0,
  ...more,
})

/** The same after an update that found the new model and a price that changed. */
export const updatedPrices = (more: Partial<ModelPrices> = {}): ModelPrices =>
  modelPrices({
    checked_at: '2030-03-05T12:00:00Z',
    models: [
      modelPrice('claude-example-5'),
      modelPrice('claude-example-6', {
        prices: tokenPrices(3, 0.0125, 15),
        source: 'litellm',
      }),
      unpricedModel('example-reviewer', { published: false }),
      modelPrice('gpt-example-5', {
        prices: tokenPrices(1.5, 0.15, 12),
        source: 'litellm',
        since: '2030-03-05T12:00:00Z',
        before: tokenPrices(1.75, 0.175, 14),
      }),
    ],
    ...more,
  })
