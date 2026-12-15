/** Key ownership is local to the writable store, even with repeated keys across stores. */
import { defineComponent, h, ref } from 'vue'

import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { draftOf } from '@/features/space-window/spaceDraft.ts'
import { provideSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'
import { useSpaceWindowForm } from '@/features/space-window/useSpaceWindowForm.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'

const space = (data_scope_id: string, space_key: string) => ({
  data_scope_id,
  space_key,
  name: space_key,
})
const main = space('main', 'MAIN')

const Form = defineComponent({
  setup: () => useSpaceWindowForm(ref(null), vi.fn()),
  render: () => h('div'),
})

function openForm() {
  const spaces = ref([main, space('attached', 'ARCH'), space('main', 'TAKEN')])
  const root = mount(
    {
      components: { Form },
      template: '<Form />',
      setup() {
        provideSpaceWindow(() => 'main', vi.fn())
        provideSpaceNames(spaces)
      },
    },
    { global: { plugins: [createAppI18n('en')] } },
  )
  return { form: root.getComponent(Form).vm, spaces }
}

it('normalizes a typed key, ignores other stores and follows a refreshed directory', () => {
  const { form, spaces } = openForm()
  form.typeKey(' ta ken ')
  expect(form.keyError).toContain('another space already has this key')
  form.typeKey('arch')
  expect(form.keyError).toBe('')
  spaces.value.push(space('main', 'ARCH'))
  expect(form.keyError).toContain('another space already has this key')
  spaces.value.pop()
  expect(form.keyError).toBe('')
})

it('allows its own unchanged key and protects an edit from borrowing another space’s key', () => {
  const { form } = openForm()
  const current = draftOf(
    main,
    {
      planning_space_id: '11111111-1111-4111-8111-111111111111',
      key: 'MAIN',
      name: 'Owner',
      key_locked: false,
      work_items: 0,
    },
    [],
  )
  form.origin = current.origin
  form.draft = current.draft
  expect(form.keyError).toBe('')
  form.typeKey('taken')
  expect(form.keyError).toContain('another space already has this key')
  form.typeKey('MAIN')
  expect(form.keyError).toBe('')
})
