/**
 * The prices of the models in use, the owner's switch for updating them and the prices they set
 * themselves, as the server keeps them (connection contract, "Model prices"). Each call answers with the whole of it.
 */

import { parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import type { JsonRequestInit } from '@/shared/api/readJsonResponse.ts'

const amount = z.number().nonnegative()
/** USD per million tokens. */
const pricesSchema = strictObject({
  input: amount,
  cached_read: amount,
  cache_write_5m: amount.nullable(),
  cache_write_1h: amount.nullable(),
  output: amount,
})
/** What a request pays for all of it once its prompt is over so many tokens. */
const longSchema = strictObject({ above: z.number().int().positive(), prices: pricesSchema })
const moment = z.iso.datetime()
/** A price the owner set, over the requests from `since` up to `until`, or on with no end. */
const ownSchema = strictObject({
  model: z.string(),
  prices: pricesSchema,
  long: longSchema.nullable(),
  since: moment,
  until: moment.nullable(),
  /** `replaced`: a later price of the owner's own stands over it now. */
  state: z.enum(['in_force', 'replaced', 'planned', 'ended']),
  /** What would apply now without it. */
  instead: strictObject({
    source: z.enum(['release', 'litellm']),
    prices: pricesSchema,
  }).nullable(),
  recounting: z.boolean(),
  /** The runs left at their former cost, since their transcripts are gone. */
  kept: z.number().int().nonnegative(),
})

export const modelPricesSchema = strictObject({
  auto: z.boolean(),
  checked_at: moment.nullable(),
  failure: strictObject({ at: moment, reason: z.string() }).nullable(),
  models: z.array(
    strictObject({
      model: z.string(),
      prices: pricesSchema.nullable(),
      long: longSchema.nullable(),
      source: z.enum(['release', 'litellm', 'own']).nullable(),
      since: moment.nullable(),
      before: pricesSchema.nullable(),
      published: z.boolean(),
    }),
  ),
  /** Tokens were spent by requests whose records name no model, so no price can be theirs. */
  unnamed: z.boolean(),
  own: z.array(ownSchema),
  /** False while the file of the owner's prices cannot be read; none is changed then. */
  own_readable: z.boolean(),
  known: z.array(z.string()),
})

export type ModelPrices = z.infer<typeof modelPricesSchema>
export type ModelPrice = ModelPrices['models'][number]
export type OwnPrice = ModelPrices['own'][number]
export type TokenPrices = OwnPrice['prices']
export type OwnPriceWrite = Pick<OwnPrice, 'long' | 'model' | 'prices' | 'since' | 'until'>

const refusalSchema = z.object({
  error: z.object({
    code: z.literal('own_price_refused'),
    field: z.string(),
    problem: z.string(),
    about: moment.nullable(),
  }),
})

/** The server keeps no such price: which field is wrong, how, and which price it overlaps. */
export class OwnPriceRefusal extends Error {
  readonly refusal: z.infer<typeof refusalSchema>['error']

  constructor(refusal: z.infer<typeof refusalSchema>['error']) {
    super(`${refusal.field}: ${refusal.problem}`)
    this.refusal = refusal
  }
}

function refused(path: string, detail: string): never {
  throw Object.assign(new Error(`${path}: ${detail}`), { code: 'prices_contract_invalid' })
}

async function request(path: string, init?: JsonRequestInit): Promise<ModelPrices> {
  const { response, payload } = await readJsonResponse(path, init)
  const refusal = response.status === 400 ? refusalSchema.safeParse(payload) : null
  if (refusal?.success) throw new OwnPriceRefusal(refusal.data.error)
  if (!response.ok)
    throw Object.assign(new Error(`${response.status} ${path}`), {
      code: 'request_failed',
      status: response.status,
    })
  return parseContract(modelPricesSchema, payload, 'prices', refused)
}

export const fetchModelPrices = () => request('/api/prices')

export const saveAutomaticPrices = (auto: boolean) =>
  request('/api/prices/settings', {
    method: 'PUT',
    boundedWrite: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ auto }),
  })

/** Add a price, put it in place of another (`replaces`), or with no `price` take that away. */
export const saveOwnPrice = (
  price: OwnPriceWrite | null,
  replaces: Pick<OwnPrice, 'model' | 'since'> | null,
) =>
  request('/api/prices/own', {
    method: 'PUT',
    boundedWrite: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ price, replaces }),
  })

/** The server reads the list before it answers, so this takes as long as that does. */
export const refreshModelPrices = () =>
  request('/api/prices/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
