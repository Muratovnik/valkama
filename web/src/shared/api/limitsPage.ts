/**
 * The address of the limits page, `/limits`, which the desktop app opens beside its icon by the
 * clock, and `/limits?mini` in its small window over every other. It stands beside the canonical
 * route grammar as a document's page does (`documentPage.ts`): it is no module of the workspace.
 */
export type LimitsPage = 'mini' | 'panel'

const LIMITS_PAGE = '/limits'

/** Which form of the limits page an address names, or null when it names none. */
export function limitsPageAddress(url: URL): LimitsPage | null {
  if (url.pathname !== LIMITS_PAGE) return null
  return url.searchParams.has('mini') ? 'mini' : 'panel'
}
