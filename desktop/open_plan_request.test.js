'use strict'

const assert = require('node:assert/strict')
const { createServer } = require('node:http')
const test = require('node:test')
const { readListener } = require('./listener_request')
const { fetchOpenPlan, fetchSessionContext } = require('./open_plan_request')

/** A local listener that answers like `/api/open-plan` and keeps what it was sent. */
async function listener(answer) {
  const seen = []
  const server = createServer((request, response) => {
    seen.push({ url: request.url, headers: request.headers })
    const [status, body] = answer(request)
    response.writeHead(status, { 'Content-Type': 'application/json' })
    response.end(body)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const appUrl = `http://127.0.0.1:${server.address().port}/`
  return { appUrl, seen, close: () => new Promise((resolve) => server.close(resolve)) }
}

test('the plan is asked for as a same-origin fetch, with the query it was given', async () => {
  const server = await listener((request) =>
    request.headers['sec-fetch-site'] === 'same-origin'
      ? [200, '{"surface":"desktop"}']
      : [403, '{"error":{"code":"fetch_metadata_refused"}}'],
  )
  try {
    const answer = await fetchOpenPlan(server.appUrl, {
      target: 'session',
      session: '3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f',
      surface: 'desktop',
      fallback: 'vscode',
    })
    assert.deepEqual(answer, { status: 200, body: '{"surface":"desktop"}' })
    assert.equal(
      server.seen[0].url,
      '/api/open-plan?target=session&session=3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f&surface=desktop&fallback=vscode',
    )
    assert.equal(server.seen[0].headers['sec-fetch-site'], 'same-origin')
    assert.equal(server.seen[0].headers.authorization, undefined)
    assert.equal(server.seen[0].headers.origin, undefined)
  } finally {
    await server.close()
  }
})

test("a session's context is asked for the same way, by its id", async () => {
  const server = await listener(() => [200, '{"kind":"session"}'])
  try {
    const answer = await fetchSessionContext(server.appUrl, '3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f')
    assert.deepEqual(answer, { status: 200, body: '{"kind":"session"}' })
    assert.equal(server.seen[0].url, '/api/session?id=3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f')
    assert.equal(server.seen[0].headers['sec-fetch-site'], 'same-origin')
    assert.equal(server.seen[0].headers.authorization, undefined)
  } finally {
    await server.close()
  }
})

test('a refusal comes back as its status, and no server as status 0', async () => {
  const server = await listener(() => [400, '{"error":{"code":"invalid_request"}}'])
  try {
    const refused = await fetchOpenPlan(server.appUrl, { target: 'session' })
    assert.equal(refused.status, 400)
  } finally {
    await server.close()
  }
  const closed = await fetchOpenPlan(server.appUrl, { target: 'session' }, { timeout: 500 })
  assert.deepEqual(closed, { status: 0, body: '' })
})

test('limits the reply in bytes and accepts exactly the limit in UTF-8', async () => {
  const exact = 'я'.repeat(512 * 1024)
  for (const suffix of ['', 'x']) {
    const server = await listener(() => [200, exact + suffix])
    try {
      const reply = await fetchOpenPlan(server.appUrl, {})
      assert.equal(reply.status, suffix ? 0 : 200)
      assert.equal(reply.body.length, suffix ? 0 : exact.length)
    } finally {
      await server.close()
    }
  }
})

test('expires even when a listener keeps sending data before every idle timeout', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200)
    const interval = setInterval(() => response.write(' '), 10)
    const end = setTimeout(() => response.end('{}'), 700)
    response.on('close', () => {
      clearInterval(interval)
      clearTimeout(end)
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  try {
    const base = `http://127.0.0.1:${server.address().port}/`
    assert.deepEqual(await fetchOpenPlan(base, {}, { timeout: 200 }), { status: 0, body: '' })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test('a truncated reply proves the port is occupied and returns no partial body', async () => {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Length': 100 })
    response.end('partial')
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const options = { host: '127.0.0.1', port: server.address().port, path: '/api/runtime' }
  try {
    const answer = await readListener(options, 1000)
    assert.deepEqual(answer, { reachable: true, status: 0, body: '' })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
  const closed = await readListener(options, 1000)
  assert.deepEqual(closed, { reachable: false, status: 0, body: '' })
})
