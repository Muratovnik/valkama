/**
 * What Valkama does with no window open: whether the server is loaded at login, which the
 * autostart entry of this computer says (connection contract, "Collecting all day"), and the
 * desktop app's icon by the clock, whose switches the app keeps. A browser has no such icon, and
 * a listener the launcher did not start may not change the entry; each then has nothing to show.
 */
import { parseContract, strictObject, z } from '@/shared/api/contract.ts'
import { readJsonResponse } from '@/shared/api/readJsonResponse.ts'
import type { JsonRequestInit } from '@/shared/api/readJsonResponse.ts'

export const collectingSchema = strictObject({
  autostart: z.string().max(32),
  available: z.boolean(),
  on: z.boolean(),
})
export type Collecting = z.infer<typeof collectingSchema>

const iconSchema = strictObject({ mini: z.boolean(), tray: z.boolean() })
export type IconSwitches = z.infer<typeof iconSchema>

function refused(path: string, detail: string): never {
  throw Object.assign(new Error(`${path}: ${detail}`), { code: 'background_contract_invalid' })
}

async function collectingRequest(init?: JsonRequestInit): Promise<Collecting> {
  const path = '/api/quota/collecting'
  const { response, payload } = await readJsonResponse(path, init)
  if (!response.ok)
    throw Object.assign(new Error(`${response.status} ${path}`), {
      code: 'request_failed',
      status: response.status,
    })
  return parseContract(collectingSchema, payload, 'quota.collecting', refused)
}

export const fetchCollecting = () => collectingRequest()

export const saveCollecting = (on: boolean) =>
  collectingRequest({
    method: 'PUT',
    boundedWrite: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ on }),
  })

/** The icon's switches, or null where this page is in no app that has them. */
export async function fetchIconSwitches(): Promise<IconSwitches | null> {
  const found = await window.valkamaDesktop?.iconSwitches?.()
  return found ? parseContract(iconSchema, found, 'desktop.icon', refused) : null
}

export async function saveIconSwitches(asked: Partial<IconSwitches>): Promise<IconSwitches> {
  const found = await window.valkamaDesktop?.changeIconSwitches?.(asked)
  return parseContract(iconSchema, found, 'desktop.icon', refused)
}
