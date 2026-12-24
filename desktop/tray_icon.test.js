'use strict'

const assert = require('node:assert/strict')
const test = require('node:test')

const { WORDS } = require('./tray_icon')

test('every word of the icon is said in both languages', () => {
  assert.deepEqual(Object.keys(WORDS.ru), Object.keys(WORDS.en))
  for (const words of Object.values(WORDS)) {
    for (const [name, text] of Object.entries(words)) assert.ok(text.trim(), name)
  }
})
