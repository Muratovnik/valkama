import { computed, effectScope, nextTick, ref } from 'vue'

import { expect, it } from 'vitest'

import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useMoreRows } from '@/shared/lib/useMoreRows.ts'

it('starts again on either filter and counts the last partial page', async () => {
  const scope = effectScope()
  const words = ref(' елка ')
  const active = ref(false)
  const entries = ['Ёлка', 'Елка в лесу', 'Елка дома', 'Berlin', 'Rome']
  const pager = scope.run(() => {
    const matches = computed(() => {
      const phrase = termOf(words.value)
      return entries.filter(
        (word) => (!active.value || word !== 'Елка дома') && holdsTerm(word, phrase),
      )
    })
    return useMoreRows(matches, 2, [words, active])
  })
  if (!pager) throw new Error('Inactive test scope')
  const { page, nextPage, revealMore } = pager
  try {
    expect(page.value).toEqual(['Ёлка', 'Елка в лесу'])
    expect(nextPage.value).toBe(1)
    revealMore()
    expect(page.value).toEqual(['Ёлка', 'Елка в лесу', 'Елка дома'])
    active.value = true
    await nextTick()
    expect(page.value).toEqual(['Ёлка', 'Елка в лесу'])
    expect(nextPage.value).toBe(0)
    words.value = ''
    await nextTick()
    expect(nextPage.value).toBe(2)
  } finally {
    scope.stop()
  }
})
