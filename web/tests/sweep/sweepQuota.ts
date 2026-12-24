/** How fresh the quota a section showed was, asked of the server beside the page. */
import type { QuotaReading } from './sweepSummary.ts'

interface QuotaAnswer {
  quota: { accounts: { windows: { state: string }[] }[]; fresh_for_seconds: number; now: string }
}

export type QuotaObservation = QuotaReading & { freshForSeconds: number }

/** Reads quota freshness at the reported time of the server at `base`. */
export async function quotaNow(base: string, width: number): Promise<QuotaObservation | null> {
  try {
    const response = await fetch(new URL('api/analytics/quota?utc_offset=0', base), {
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return null
    const { quota } = (await response.json()) as QuotaAnswer
    if (
      !Number.isFinite(Date.parse(quota.now)) ||
      !Number.isFinite(quota.fresh_for_seconds) ||
      quota.fresh_for_seconds <= 0
    )
      return null
    const states = quota.accounts.flatMap(({ windows }) => windows.map(({ state }) => state))
    return {
      width,
      at: quota.now,
      fresh: states.filter((state) => state === 'fresh').length,
      silent: states.filter((state) => state === 'silent').length,
      freshForSeconds: quota.fresh_for_seconds,
    }
  } catch {
    return null
  }
}
