import assert from 'node:assert/strict'

import { effectScope, nextTick, ref } from 'vue'

import { test } from 'vitest'

import { cardNaming, useShownCardTitle } from '@/shared/lib/shownCardTitle.ts'
import type { ShownCard } from '@/shared/lib/shownCardTitle.ts'

const primary = { data_scope_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', space_key: 'TASK' }
const attached = { data_scope_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', space_key: 'TASK' }
const tray = { reference: 'TASK-8', space_ref: primary }
const window = { reference: 'TASK-9', space_ref: primary }

/** A card mounted in a scope of its own, showing whatever `item` holds. */
function card(item: ShownCard | null) {
  const shown = ref(item)
  const scope = effectScope()
  scope.run(() => useShownCardTitle(() => shown.value))
  return { shown, close: () => scope.stop() }
}

test('the window names a card by its number until the card has read its item', async () => {
  assert.equal(cardNaming(null), null)
  assert.equal(cardNaming(undefined), null)
  const opened = card(null)
  try {
    assert.equal(cardNaming(tray), 'TASK-8')
    opened.shown.value = { ...tray, title: 'Fix the tray' }
    await nextTick()
    assert.equal(cardNaming(tray), 'TASK-8 · Fix the tray')
    assert.equal(cardNaming(window), 'TASK-9')
    opened.shown.value = { ...tray, title: '' }
    await nextTick()
    assert.equal(cardNaming(tray), 'TASK-8')
  } finally {
    opened.close()
  }
})

// A card opened over another and closed again, as Back does, leaves the one beneath named.
test('every card names its own item, and a card that goes takes back only its own', () => {
  const first = card({ ...tray, title: 'Fix the tray' })
  const second = card({ ...window, title: 'Name the window' })
  assert.equal(cardNaming(window), 'TASK-9 · Name the window')
  second.close()
  assert.equal(cardNaming(tray), 'TASK-8 · Fix the tray')
  assert.equal(cardNaming(window), 'TASK-9')
  first.close()
  assert.equal(cardNaming(tray), 'TASK-8')
})

// An attached store may hold a space of the same key, and so an item of the same number.
test('an item of the same number in another store keeps its own title', () => {
  const own = card({ ...tray, title: 'Fix the tray' })
  const other = card({ reference: 'TASK-8', space_ref: attached, title: 'Paint the fence' })
  try {
    assert.equal(cardNaming(tray), 'TASK-8 · Fix the tray')
    assert.equal(cardNaming({ ...tray, space_ref: attached }), 'TASK-8 · Paint the fence')
  } finally {
    own.close()
    other.close()
  }
})
