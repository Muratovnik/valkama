'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const { waitingLine, waitingOf } = require('./waiting_questions')

const answer = (waiting, status = 'searched') => ({ waiting, coverage: [{ status }] })
const waits = (count, sessions = []) => ({ count, answer: count, accept: 0, sessions })

test('the number is the server\u2019s own, and one that may be short says so', () => {
  assert.deepEqual(waitingOf(answer(waits(4))), { count: 4, more: false })
  assert.deepEqual(waitingOf(answer(waits(4), 'unavailable')), { count: 4, more: true })
  assert.deepEqual(waitingOf(answer(waits(4, null))), { count: 4, more: true })
})

test('an answer with no number in it is no number, not none', () => {
  for (const broken of [null, {}, answer(null), answer(waits('4')), answer(waits(-1))]) {
    assert.equal(waitingOf(broken), null)
  }
  assert.equal(waitingLine(null, 'en'), 'Waiting for your answer: ?')
  assert.equal(waitingLine({ count: 0, more: false }, 'en'), '')
})
