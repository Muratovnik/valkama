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
/** What the view hands over: `returned` is its own way back to the card the reader went on to. */
const view = (panel: HTMLElement, empty: () => HTMLElement | undefined, returned = vi.fn()) => ({
  empty,
  returnToView: returned,
  workspace: () => panel,
})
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
      view(panel, () => empty.value),
      () => 'MAIN',
    ),
  )
  end?.endReview()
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
      view(panel, () => words),
      () => 'MAIN',
    ),
  )
  end?.endReview()
  await frames()
  field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  field.focus()
  panel.inert = false
  await frames()
  expect(document.activeElement).toBe(field)
})

it.each([
  { from: 'the page', kept: false },
  { from: 'the tab strip', kept: true },
])('takes the reader back to the place once the view is in front, focus on $from', async (row) => {
  const { field: strip, panel } = board()
  panel.inert = true
  const returned = vi.fn()
  const end = scope.run(() =>
    useReviewEnd(
      view(panel, () => undefined, returned),
      () => 'MAIN',
    ),
  )
  if (row.kept) strip.focus()
  end?.returnToView()
  await frames()
  expect(returned).not.toHaveBeenCalled()

  panel.inert = false
  await frames()
  expect(returned).toHaveBeenCalledTimes(row.kept ? 0 : 1)
})
