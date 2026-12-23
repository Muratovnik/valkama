/**
 * The prices of the models in use and the owner's switch for updating them, as the server
 * keeps them (connection contract, "Model prices"). Each call answers with the whole of it.
 */

import { parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import type { JsonRequestInit } from '@/shared/api/readJsonResponse.ts'

const amount = z.number().nonnegative()
/** USD per million tokens. */
const pricesSchema = strictObject({ input: amount, cached_read: amount, output: amount })
const moment = z.iso.datetime()

export const modelPricesSchema = strictObject({
  auto: z.boolean(),
  checked_at: moment.nullable(),
  failure: strictObject({ at: moment, reason: z.string() }).nullable(),
  models: z.array(
    strictObject({
      model: z.string(),
      prices: pricesSchema.nullable(),
      source: z.enum(['release', 'litellm']).nullable(),
      since: moment.nullable(),
      before: pricesSchema.nullable(),
      published: z.boolean(),
    }),
  ),
})

export type ModelPrices = z.infer<typeof modelPricesSchema>
export type ModelPrice = ModelPrices['models'][number]

function refused(path: string, detail: string): never {
  throw Object.assign(new Error(`${path}: ${detail}`), { code: 'prices_contract_invalid' })
}

async function request(path: string, init?: JsonRequestInit): Promise<ModelPrices> {
  const { response, payload } = await readJsonResponse(path, init)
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

/** The server reads the list before it answers, so this takes as long as that does. */
export const refreshModelPrices = () =>
  request('/api/prices/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  })
