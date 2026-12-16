import { effectScope, nextTick } from 'vue'

import { expect, it, vi } from 'vitest'

import { useFontRevision } from '@/shared/lib/useFontRevision.ts'

it('remeasures every active layout and stops listening when the last one leaves', async () => {
  const fonts = new EventTarget()
  const original = Object.getOwnPropertyDescriptor(document, 'fonts')
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts })
  const first = effectScope()
  const second = effectScope()
  try {
    const added = vi.spyOn(fonts, 'addEventListener')
    const one = first.run(useFontRevision)
    const two = second.run(useFontRevision)
    await nextTick()
    expect(added).toHaveBeenCalledTimes(1)
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(one?.value).toBe(1)
    expect(two?.value).toBe(1)
    first.stop()
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(two?.value).toBe(2)
    second.stop()
    fonts.dispatchEvent(new Event('loadingdone'))
    expect(two?.value).toBe(2)
  } finally {
    first.stop()
    second.stop()
    if (original) Object.defineProperty(document, 'fonts', original)
    else Reflect.deleteProperty(document, 'fonts')
  }
})
