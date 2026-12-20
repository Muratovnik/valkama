import { vi } from 'vitest'

export type Answer = { body: unknown; status?: number }
type Held = { body: unknown; release: (answer?: Answer) => void }

export const STORED = {
  enabled: true,
  events: { question: true, review: false, launchFailed: false, quota: false },
  content: 'title',
  locale: 'en',
}
export const WINDOWS_READY = { state: 'enabled', setting: 0, reason: null }
export const TRIAL_SHOWN = { ...WINDOWS_READY, shown: true }

export function statusOf(shortcut: boolean, windows: unknown = WINDOWS_READY) {
  return { shortcut, windows, helper: true, autostart: 'disabled' }
}

export const STATUS_READY = statusOf(true)

function json({ body, status = 200 }: Answer) {
  return new Response(JSON.stringify(body), { status })
}

/** The server this screen talks to; a test replaces the answers it is about. */
export function serve(
  options: {
    holdSettings?: boolean
    holdTest?: boolean
    holdWrites?: boolean
    initial?: typeof STORED
    settings?: () => Answer
    status?: () => Answer
    test?: () => Answer
  } = {},
) {
  let stored = options.initial ?? STORED
  const writes: unknown[] = []
  const held: Held[] = []
  const calls: string[] = []
  const holdable = (body: unknown, answer: () => Answer) =>
    new Promise<Response>((resolve) => {
      held.push({
        body,
        release: (given) => {
          resolve(json(given ?? answer()))
        },
      })
    })
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = input as string
    const method = init?.method ?? 'GET'
    calls.push(`${method} ${url}`)
    if (url === '/api/security/bootstrap') return json({ body: { session_token: 'x'.repeat(64) } })
    // The listener refuses a write that does not say it is JSON.
    if (method !== 'GET' && new Headers(init?.headers).get('Content-Type') !== 'application/json')
      return json({ body: { error: { code: 'unsupported', message: 'not JSON' } }, status: 415 })
    if (url === '/api/alerts/settings' && method === 'POST') {
      const body = JSON.parse(init?.body as string) as Partial<typeof STORED>
      writes.push(body)
      const save = () => {
        stored = { ...stored, ...body, events: { ...stored.events, ...body.events } }
        return { body: stored }
      }
      return options.holdWrites ? holdable(body, save) : json(save())
    }
    if (url === '/api/alerts/settings' && method === 'GET') {
      const answer = options.settings ?? (() => ({ body: stored }))
      return options.holdSettings ? holdable(null, answer) : json(answer())
    }
    if (url === '/api/alerts/status') return json(options.status?.() ?? { body: STATUS_READY })
    if (url === '/api/alerts/test') {
      const answer = options.test ?? (() => ({ body: TRIAL_SHOWN }))
      return options.holdTest ? holdable(null, answer) : json(answer())
    }
    return new Response('{}', { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return { calls, held, writes, current: () => stored }
}
