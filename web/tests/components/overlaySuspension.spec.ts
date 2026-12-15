import { defineComponent, ref } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import OverlayHost from '@/shared/ui/OverlayHost.vue'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'

import { present } from '../support/present.ts'

const mounted: ReturnType<typeof mount>[] = []

/** A draft lives in the form itself, so remounting it on a tab switch would lose the value. */
function tab(name: string, hidden = false) {
  const paused = ref(hidden)
  const child = ref(false)
  const close = vi.fn()
  const wrapper = mount(
    defineComponent({
      components: { OverlayHost },
      setup() {
        const held = provideOverlayScope(() => paused.value)
        return { child, close, held, name }
      },
      template: `
        <div :data-held="held">
          <OverlayHost :open="true" :aria-label="name" @close="close">
            <button>Cancel</button>
            <input :aria-label="name" />
            <OverlayHost :open="child" aria-label="Check" @close="child = false">
              <button>Back</button>
              <textarea aria-label="Reason"></textarea>
            </OverlayHost>
          </OverlayHost>
        </div>`,
    }),
    { attachTo: document.body },
  )
  mounted.push(wrapper)
  const held = () => wrapper.attributes('data-held')
  return { child, close, held, paused }
}

afterEach(async () => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
  await flushPromises()
  document.body.style.overflow = ''
})

function current() {
  return document.querySelector('[role="dialog"]')?.getAttribute('aria-label')
}

function escape() {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  )
}

it('returns the keyboard and the field to the right tab without closing its form', async () => {
  document.body.style.overflow = 'auto'
  const a = tab('First')
  const b = tab('Second', true)
  await flushPromises()
  const field = present(
    document.querySelector<HTMLInputElement>('input[aria-label="First"]'),
    'first form',
  )
  field.value = 'Keep only here'
  field.focus()
  expect(current()).toBe('First')
  expect(b.held()).toBe('true')

  a.paused.value = true
  await flushPromises()
  expect(current()).toBeUndefined()
  expect(field.closest('[hidden][inert]')).not.toBeNull()
  expect(document.body.style.overflow).toBe('auto')
  expect(a.held()).toBe('true')
  b.paused.value = false
  await flushPromises()
  expect(current()).toBe('Second')
  escape()
  expect(a.close).not.toHaveBeenCalled()
  expect(b.close).toHaveBeenCalledOnce()

  b.paused.value = true
  a.paused.value = false
  await flushPromises()
  expect(current()).toBe('First')
  expect(document.activeElement).toBe(field)
  expect(field.value).toBe('Keep only here')
  expect(a.held()).toBe('false')
  expect(document.body.style.overflow).toBe('hidden')
})

it('resumes the nested dialog first and dismisses only that dialog on Escape', async () => {
  const a = tab('First')
  await flushPromises()
  a.child.value = true
  await flushPromises()
  const field = present(document.querySelector('textarea'), 'reason')
  field.value = 'Still needed'
  field.focus()
  a.paused.value = true
  await flushPromises()
  expect(current()).toBeUndefined()
  expect(a.child.value).toBe(true)
  expect(a.close).not.toHaveBeenCalled()

  a.paused.value = false
  await flushPromises()
  expect(current()).toBe('Check')
  expect(document.activeElement).toBe(field)
  expect(field.value).toBe('Still needed')
  escape()
  await flushPromises()
  expect(a.child.value).toBe(false)
  expect(current()).toBe('First')
  expect(a.close).not.toHaveBeenCalled()
})
