/**
 * A limit on what a person types, as the server holds it: counted in characters (Unicode code
 * points), never by cutting. A text of the allowed length goes whole; a longer one stays whole
 * in its field, which says how far to shorten it, and nothing is sent.
 */
import { h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'

import { useAccountActions } from '@/pages/analytics/composables/useAccountActions.ts'

import InspectorDescription from '@/widgets/work-item-inspector/components/InspectorDescription.vue'
import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import InspectorRenameDialog from '@/widgets/work-item-inspector/components/InspectorRenameDialog.vue'

import {
  commentWorkItem,
  updateWorkItemDescription,
  updateWorkItemFacts,
} from '@/shared/api/planningApi.ts'
import { i18n } from '@/shared/i18n/index.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import ReasonStrip from '@/shared/ui/ReasonStrip.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { workItemFixture as record } from '../fixtures/workItem.ts'
import { stubAccountNames } from '../support/accountNames.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  commentWorkItem: vi.fn(),
  updateWorkItemDescription: vi.fn(),
  updateWorkItemFacts: vi.fn(),
}))
const reread = vi.fn(() => Promise.resolve())
const global = { plugins: [i18n] }
const drawNothing = () => h('div')

it('measures one line without the spaces at its ends, as the server does, and lines with them', async () => {
  const wrapper = mount(VTextInput, {
    props: { label: 'Name', maxlength: 4, modelValue: '  🍵abЯ  ' },
    global,
  })
  const refused = () => wrapper.get('input, textarea').attributes('aria-invalid')
  // The browser's own attribute would cut the text by units, unseen.
  expect(wrapper.get('input').attributes('maxlength')).toBeUndefined()
  expect(refused()).toBeUndefined()
  await wrapper.setProps({ rows: 2 })
  expect(refused()).toBe('true')
  expect(wrapper.text()).toContain('Shorten the text to 4 characters.')
})

it('says why a longer text is refused in the foot of the editor, over what the host says', async () => {
  const wrapper = mount(MarkdownEditor, {
    props: { label: 'Comment', maxlength: 6, modelValue: '🍵abcdЯ' },
    global,
  })
  const field = wrapper.get<HTMLTextAreaElement>('textarea')
  expect(field.attributes('maxlength')).toBeUndefined()
  expect(field.attributes('aria-invalid')).toBeUndefined()
  await wrapper.setProps({ error: 'Not sent.', modelValue: '🍵abcdЯ!' })
  expect(field.element.value).toBe('🍵abcdЯ!')
  expect(field.attributes('aria-invalid')).toBe('true')
  const reason = wrapper.get('[role="alert"]')
  expect(reason.text()).toBe('Shorten the text to 6 characters.')
  expect(field.attributes('aria-describedby')).toBe(reason.attributes('id'))
})

it.each([
  ['a description', InspectorDescription, 20_000, updateWorkItemDescription],
  ['a comment', InspectorDiscussion, 8000, commentWorkItem],
] as const)(
  'sends %s of the allowed length and holds a longer one',
  async (_, host, limit, write) => {
    vi.mocked(write).mockResolvedValue({ revision: 2 } as never)
    const allowed = `🍵${'x'.repeat(limit - 2)}Я`
    const wrapper = mount(host as typeof InspectorDescription, {
      props: { reread, item: record('Task', 1), writable: true },
      global,
    })
    // The description opens on its own press; the comment's field is there from the start.
    for (const opener of wrapper.findAll('button[aria-label="Add description"]'))
      await opener.trigger('click')
    const field = wrapper.get<HTMLTextAreaElement>('textarea')
    await field.setValue(`${allowed}!`)
    await wrapper.get('form').trigger('submit')
    expect(field.element.value).toBe(`${allowed}!`)
    expect(wrapper.text()).toContain(`Shorten the text to ${String(limit)} characters.`)
    expect(write).not.toHaveBeenCalled()
    await field.setValue(allowed)
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    expect(JSON.stringify(vi.mocked(write).mock.calls)).toContain(allowed)
  },
)

it('renames to a title of the allowed length and holds a longer one', async () => {
  vi.mocked(updateWorkItemFacts).mockResolvedValue({ revision: 2 } as never)
  const wrapper = mount(InspectorRenameDialog, {
    props: { reread, item: record('Task', 1) },
    global,
    attachTo: document.body,
  })
  await flushPromises()
  const allowed = `🍵${'t'.repeat(198)}Я`
  const field = wrapper.getComponent(VTextInput)
  const save = () => document.querySelector<HTMLButtonElement>('button[type="submit"]')
  await field.get('textarea').setValue(`${allowed}!`)
  expect(save()?.disabled).toBe(true)
  await field.get('textarea').setValue(allowed)
  expect(save()?.disabled).toBe(false)
  save()?.click()
  await flushPromises()
  expect(updateWorkItemFacts).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ title: allowed }),
  )
  wrapper.unmount()
})

it('confirms with a reason of the allowed length and holds a longer one', async () => {
  const wrapper = mount(ReasonStrip, {
    props: {
      about: 'made-up move',
      cancelLabel: 'Keep',
      confirmLabel: 'Go on',
      label: 'Reason',
      message: 'Sure?',
      missing: 'Say why.',
    },
    global,
  })
  const allowed = `🍵${'r'.repeat(398)}Я`
  const confirm = () =>
    wrapper
      .findAll('button')
      .find((button) => button.text() === 'Go on')
      ?.trigger('click')
  await wrapper.get('textarea').setValue(`${allowed}!`)
  await confirm()
  expect(wrapper.emitted('confirm')).toBeUndefined()
  expect(wrapper.text()).toContain('Shorten the text to 400 characters.')
  await wrapper.get('textarea').setValue(allowed)
  await confirm()
  expect(wrapper.emitted('confirm')).toEqual([[allowed]])
})

it('keeps an account’s name over eighty characters in its open field and saves none of it', async () => {
  const server = stubAccountNames()
  const account = 'one/two'
  let actions!: ReturnType<typeof useAccountActions>
  const wrapper = mount(
    {
      setup() {
        actions = useAccountActions({
          account: () => ({
            account,
            organization: 'one',
            account_uuid: 'two',
            weekly_reset: null,
            shared: false,
            name: null,
            organization_name: null,
            plan: null,
            no_source: false,
            unread_time_share: null,
            windows: [],
          }),
          fieldId: 'name',
          focusMenu: vi.fn(),
          renamed: vi.fn(),
        })
        return drawNothing
      },
    },
    { global: { plugins: [analyticsI18n('en')] } },
  )
  const allowed = `🍵${'n'.repeat(79)}`
  actions.type(`${allowed}!`)
  await actions.save()
  expect(server.writes).toEqual([])
  expect(actions.draft.value).toBe(`${allowed}!`)
  actions.type(allowed)
  await actions.save()
  expect(server.stored[account]).toBe(allowed)
  wrapper.unmount()
  vi.unstubAllGlobals()
})
