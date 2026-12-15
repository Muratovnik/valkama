import assert from 'node:assert/strict'

import { effectScope, nextTick, ref } from 'vue'

import { test } from 'vitest'

import { cardNaming, useShownCardTitle } from '@/shared/lib/shownCardTitle.ts'
import type { ShownCard } from '@/shared/lib/shownCardTitle.ts'

/** A card mounted in a scope of its own, showing whatever `item` holds. */
function card(item: ShownCard | null) {
  const shown = ref(item)
  const scope = effectScope()
  scope.run(() => useShownCardTitle(() => shown.value))
  return { shown, close: () => scope.stop() }
}

const tray = { reference: 'TASK-8' }

test('the window names a card by its number until the card has read its item', async () => {
  assert.equal(cardNaming(null), null)
  const opened = card(null)
  try {
    assert.equal(cardNaming(tray), 'TASK-8')
    opened.shown.value = { reference: 'TASK-8', title: 'Fix the tray' }
    await nextTick()
    assert.equal(cardNaming(tray), 'TASK-8 · Fix the tray')
    assert.equal(cardNaming({ reference: 'TASK-9' }), 'TASK-9')
    opened.shown.value = { reference: 'TASK-8', title: '' }
    await nextTick()
    assert.equal(cardNaming(tray), 'TASK-8')
  } finally {
    opened.close()
  }
})

// A card opened over another and closed again, as Back does, leaves the one beneath named.
test('every card names its own item, and a card that goes takes back only its own', () => {
  const first = card({ reference: 'TASK-8', title: 'Fix the tray' })
  const second = card({ reference: 'TASK-9', title: 'Name the window' })
  assert.equal(cardNaming({ reference: 'TASK-9' }), 'TASK-9 · Name the window')
  second.close()
  assert.equal(cardNaming(tray), 'TASK-8 · Fix the tray')
  assert.equal(cardNaming({ reference: 'TASK-9' }), 'TASK-9')
  first.close()
  assert.equal(cardNaming(tray), 'TASK-8')
})
