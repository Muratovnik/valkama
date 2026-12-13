'use strict'

const { readListener } = require('./listener_request')

// The main process asks the local server what a click opens.
//
// `GET /api/open-plan` answers only a same-origin fetch, because its plan names
// local paths (docs/connection-contract.md, "What a click opens"). A browser
// sets `Sec-Fetch-Site` itself and a page cannot; a local process may send it,
// and the contract names this process as one that does. No credential is sent:
// the route takes none.

const PLAN_PATH = '/api/open-plan'
const TIMEOUT_MS = 5000

/** `{status, body}` for one plan request; status 0 when the server did not answer. */
async function fetchOpenPlan(appUrl, parameters, options = {}) {
  const base = new URL(appUrl)
  const query = new URLSearchParams(parameters).toString()
  const { status, body } = await readListener(
    {
      host: base.hostname,
      port: base.port,
      path: `${PLAN_PATH}?${query}`,
      headers: { 'Sec-Fetch-Site': 'same-origin', Accept: 'application/json' },
    },
    options.timeout || TIMEOUT_MS,
    options.request,
  )
  return { status, body }
}

module.exports = { PLAN_PATH, fetchOpenPlan }
