import { vi } from 'vitest'

import type { decisionsDouble } from '../support/decisionsDouble.ts'

type Double = ReturnType<typeof decisionsDouble>

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

/** The server: the double's summary, failed for the first `fail` reads. */
export function serveDecisions(
  double: Double,
  fail = 0,
  before?: (offset: string | null) => Promise<void>,
) {
  let failed = 0
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const url = new URL(input as string, 'http://valkama.test')
      if (url.pathname === '/api/security/bootstrap') return json({ session_token: 'x'.repeat(64) })
      if (url.pathname !== '/api/planning/decisions') return json({}, 404)
      if (failed < fail) {
        failed += 1
        return json({ error: { code: 'unavailable', message: 'busy' } }, 503)
      }
      await before?.(url.searchParams.get('offset'))
      return json(double.read(url.searchParams))
    }),
  )
}
