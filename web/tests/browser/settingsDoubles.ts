/** What the server keeps for Settings between a page's requests: account names and prices. */
import type { Request } from '@playwright/test'

import type { OwnPriceWrite } from '@/shared/api/pricesApi.ts'

import { modelPrices, ownPrice, updatedPrices } from '../support/modelPrices.ts'

type NamesWrite = { names: Record<string, string>; replace?: boolean }
type Fulfill = (body: unknown) => Promise<void>

/** The names as the server keeps them, and every write of them, as the server takes it. */
export function accountNamesDouble(given: Record<string, string> = {}) {
  const accountNames: Record<string, string> = { ...given }
  const accountNameWrites: NamesWrite[] = []
  const write = (body: NamesWrite) => {
    accountNameWrites.push(body)
    for (const [id, name] of Object.entries(body.names)) {
      if (body.replace === false) {
        if (name && !Object.hasOwn(accountNames, id)) accountNames[id] = name
      } else if (name) accountNames[id] = name
      else Reflect.deleteProperty(accountNames, id)
    }
  }
  const routes = (request: Request, fulfill: Fulfill) => ({
    '/api/quota/account-names': () => {
      if (request.method() === 'PUT') write(request.postDataJSON() as NamesWrite)
      return fulfill({ names: { ...accountNames } })
    },
  })
  return { accountNames, accountNameWrites, routes }
}

/** A switch is kept, and an update finds what `updatedPrices` holds. */
export function modelPricesDouble() {
  let prices = modelPrices()
  return (request: Request, fulfill: Fulfill) => ({
    '/api/prices': () => fulfill(prices),
    '/api/prices/settings': () => {
      prices = { ...prices, ...(request.postDataJSON() as { auto: boolean }) }
      return fulfill(prices)
    },
    '/api/prices/own': () => {
      const { price } = request.postDataJSON() as { price: OwnPriceWrite | null }
      const own = price ? [ownPrice({ ...price, instead: null })] : []
      prices = {
        ...prices,
        own,
        models: prices.models.map((one) =>
          one.model === price?.model ? { ...one, prices: price.prices, source: 'own' } : one,
        ),
      }
      return fulfill(prices)
    },
    '/api/prices/refresh': () => {
      prices = updatedPrices({ auto: prices.auto })
      return fulfill(prices)
    },
  })
}
