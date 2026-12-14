import { secureFetch } from '@/shared/api/secureFetch.ts'

type JsonResponse = { payload: unknown; response: Response }
export type JsonRequestInit = RequestInit & { boundedWrite?: true }

const RESPONSE_TIMEOUT_MS = 15_000

async function consume(
  input: string,
  init?: RequestInit,
  onHeaders?: () => void,
): Promise<JsonResponse> {
  const response = await secureFetch(input, init)
  onHeaders?.()
  const payload: unknown = await response.json().catch(() => {
    init?.signal?.throwIfAborted()
    return null
  })
  return { response, payload }
}

/**
 * A read the network refused never reached the service, so what failed is the
 * connection, and it says so: the browser's own `TypeError` carried no code,
 * and a card opened while the server was away read as a record that could not
 * be loaded.
 */
function connectionLost(error: unknown, signal: AbortSignal): unknown {
  if (!(error instanceof TypeError) || signal.aborted) return error
  return Object.assign(new Error('Connection to the local service lost', { cause: error }), {
    code: 'connection_lost',
  })
}

/**
 * A longer wait for a report never extends a stalled body. Only short writes
 * with a reconciliation path opt in. Never retry a write on timeout.
 */
export async function readJsonResponse(
  input: string,
  options?: JsonRequestInit,
  timeoutMs = RESPONSE_TIMEOUT_MS,
): Promise<JsonResponse> {
  const { boundedWrite, ...init } = options ?? {}
  if (!boundedWrite && (init.method ?? 'GET').toUpperCase() !== 'GET') return consume(input, init)
  const controller = new AbortController()
  const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal
  let timer: ReturnType<typeof setTimeout> | undefined
  let bodyTimer: ReturnType<typeof setTimeout> | undefined
  const read = new Promise<JsonResponse>((resolve, reject) => {
    const expire = () => {
      reject(Object.assign(new Error('Request timed out'), { code: 'request_timeout' }))
      controller.abort()
    }
    timer = setTimeout(expire, timeoutMs)
    consume(input, { ...init, signal }, () => {
      if (timeoutMs > RESPONSE_TIMEOUT_MS && !signal.aborted) {
        bodyTimer = setTimeout(expire, RESPONSE_TIMEOUT_MS)
      }
    }).then(resolve, reject)
  })
  try {
    return await read
  } catch (error) {
    throw connectionLost(error, signal)
  } finally {
    clearTimeout(timer)
    clearTimeout(bodyTimer)
  }
}
