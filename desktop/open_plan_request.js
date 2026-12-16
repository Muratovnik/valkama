'use strict'

const { readListener } = require('./listener_request')

// The main process asks the local server what a click opens, and, for the owner's
// own command, the session's context, whose mapped root is that command's `{cwd}`.
//
// `GET /api/open-plan` answers only a same-origin fetch, because its plan names
// local paths (docs/connection-contract.md, "What a click opens"). A browser
// sets `Sec-Fetch-Site` itself and a page cannot; a local process may send it,
// and the contract names this process as one that does. No credential is sent:
// the route takes none. `GET /api/session` is asked the same way.

const PLAN_PATH = '/api/open-plan'
const SESSION_PATH = '/api/session'
const TIMEOUT_MS = 5000

/** `{status, body}` for one plan request; status 0 when the server did not answer. */
function fetchOpenPlan(appUrl, parameters, options = {}) {
  return fetchJson(appUrl, PLAN_PATH, parameters, options)
}

/** `{status, body}` for a session's context, as `fetchOpenPlan` answers. */
function fetchSessionContext(appUrl, session, options = {}) {
  return fetchJson(appUrl, SESSION_PATH, { id: session }, options)
}

async function fetchJson(appUrl, route, parameters, options) {
  const base = new URL(appUrl)
  const query = new URLSearchParams(parameters).toString()
  const { status, body } = await readListener(
    {
      host: base.hostname,
      port: base.port,
      path: `${route}?${query}`,
      headers: { 'Sec-Fetch-Site': 'same-origin', Accept: 'application/json' },
    },
    options.timeout || TIMEOUT_MS,
    options.request,
  )
  return { status, body }
}

module.exports = { PLAN_PATH, fetchOpenPlan, fetchSessionContext }
