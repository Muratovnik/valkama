import { effectScope, ref } from 'vue'

import { afterEach, expect, it, vi } from 'vitest'

import { useReviewEnd } from '@/pages/planning/composables/useReviewEnd.ts'

/** The board's panel, inert while a card stands over it, and the words that say nothing is left. */
function board() {
  const panel = document.createElement('div')
  const words = document.createElement('div')
  const field = document.createElement('input')
  words.tabIndex = -1
  panel.append(words)
  document.body.append(panel, field)
  return { field, panel, words }
}

const scope = effectScope()
const frames = async () => {
  for (let frame = 0; frame < 3; frame += 1)
    await new Promise((resolve) => requestAnimationFrame(resolve))
}

afterEach(() => {
  document.body.replaceChildren()
})

it('waits for the card to close when the words are drawn under it', async () => {
  const { panel, words } = board()
  panel.inert = true
  const asked = vi.spyOn(words, 'focus')
  const empty = ref<HTMLElement>()
  const end = scope.run(() =>
    useReviewEnd(
      () => empty.value,
      () => 'MAIN',
    ),
  )
  end?.()
  empty.value = words
  await frames()
  expect(asked).not.toHaveBeenCalled()

  panel.inert = false
  await frames()
  expect(document.activeElement).toBe(words)
})

it('leaves focus where the reader took it while the card was closing', async () => {
  const { field, panel, words } = board()
  panel.inert = true
  const end = scope.run(() =>
    useReviewEnd(
      () => words,
      () => 'MAIN',
    ),
  )
  end?.()
  await frames()
  field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  field.focus()
  panel.inert = false
  await frames()
  expect(document.activeElement).toBe(field)
})
