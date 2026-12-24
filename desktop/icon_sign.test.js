'use strict'

const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const net = require('node:net')
const test = require('node:test')

const { FAREWELL, raiseSign, signPath } = require('./icon_sign')

test('the address is the one the server side looks at', () => {
  // `tests/test_app_icon.py` holds that side to the same example.
  assert.equal(
    signPath({ VALKAMA_TRAY_MUTEX: 'Local\\Slot', USERNAME: 'Ann' }),
    '\\\\.\\pipe\\valkama-icon-a1afd49be0d432b1cbb4fde225f4db20',
  )
})

test('a reader is told of an end that was asked for', { skip: process.platform !== 'win32' }, async () => {
  const path = signPath({ VALKAMA_TRAY_MUTEX: randomUUID() })
  const failures = []
  const sign = raiseSign({ path, log: (event) => failures.push(event) })
  await new Promise((resolve) => setImmediate(resolve)) // the pipe opens in the next turn
  const reader = net.connect(path)
  let said = ''
  reader.setEncoding('utf8').on('data', (text) => (said += text))
  const closed = new Promise((resolve) => reader.once('close', resolve))
  await new Promise((resolve) => reader.once('connect', resolve))

  await sign.leave()
  await closed
  assert.equal(said, FAREWELL)
  assert.deepEqual(failures, [])

  const gone = await new Promise((resolve) => net.connect(path).once('error', resolve))
  assert.equal(gone.code, 'ENOENT')
})
