import { defineComponent, h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import { messages } from '@/shared/i18n/index.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import ReasonStrip from '@/shared/ui/ReasonStrip.vue'

import { present } from '../support/present.ts'

/** What is typed in a form is not dropped by leaving the form: a dialog asks, a reason stays. */

const mounted: ReturnType<typeof mount>[] = []
const global = { plugins: [createI18n({ legacy: false, locale: 'en', messages })] }

afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
})

function dialog(options: { unsaved: boolean; keeps?: boolean; writing?: boolean }) {
  const said: string[] = []
  const unsaved = ref(options.unsaved)
  const Host = defineComponent({
    render: () =>
      h(
        DialogFrame,
        {
          open: true,
          title: 'Name the space',
          closeLabel: 'Close',
          keeps: options.keeps ?? false,
          unsaved: unsaved.value,
          writing: options.writing ?? false,
          onClose: () => said.push('close'),
          onDrop: () => said.push('drop'),
          onSubmit: () => said.push('submit'),
        },
        {
          default: () => h('input', { 'aria-label': 'Name' }),
          footer: ({ leave }: { leave: () => void }) => [
            h('button', { type: 'button', onClick: leave }, 'Cancel'),
            h('button', { type: 'submit' }, 'Save'),
          ],
        },
      ),
  })
  mounted.push(mount(Host, { attachTo: document.body, global }))
  return { said, unsaved }
}

const question = () => document.querySelector<HTMLElement>('[data-part="leaving"]')
async function press(name: string) {
  const found = [...document.querySelectorAll<HTMLElement>('button')].find(
    (node) => (node.getAttribute('aria-label') ?? node.textContent).trim() === name,
  )
  present(found, name).click()
  await flushPromises()
}
async function escape() {
  const field = present(document.querySelector('input'), 'the field')
  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await flushPromises()
}
const WAYS = [
  ['Escape', escape],
  ['the cross', () => press('Close')],
  ['the foot', () => press('Cancel')],
] as const

describe.each(WAYS)('a dialog left by %s', (_name, leave) => {
  it('closes at once with nothing to lose', async () => {
    const { said } = dialog({ unsaved: false })
    await leave()
    expect(question()).toBeNull()
    expect(said.at(-1)).toBe('close')
  })

  it('asks first where something typed would go, and goes only on that answer', async () => {
    const { said } = dialog({ unsaved: true })
    await leave()
    expect(question()?.textContent).toContain('What you typed is not saved.')
    expect(said).toEqual([])
    await press('Keep editing')
    expect(question()).toBeNull()
    expect(said).toEqual([])
    await leave()
    await press('Discard')
    expect(said).toEqual(['drop', 'close'])
  })

  it('stays while its write is on the way', async () => {
    const { said } = dialog({ unsaved: true, writing: true })
    await leave()
    expect(question()).toBeNull()
    expect(said).toEqual([])
  })
})

describe('a dialog that keeps its draft for the next opening', () => {
  it.each(WAYS.slice(0, 2))('closes at %s without a question', async (_name, leave) => {
    const { said } = dialog({ keeps: true, unsaved: true })
    await leave()
    expect(question()).toBeNull()
    expect(said).toEqual(['close'])
  })

  it('asks at the foot, whose way out throws the draft away', async () => {
    const { said } = dialog({ keeps: true, unsaved: true })
    await press('Cancel')
    expect(question()).not.toBeNull()
    await press('Discard')
    expect(said).toEqual(['drop', 'close'])
  })
})

it('sends nothing while the question stands, and drops it once nothing would be lost', async () => {
  const { said, unsaved } = dialog({ unsaved: true })
  await escape()
  present(document.querySelector('form'), 'the form').dispatchEvent(
    new Event('submit', { bubbles: true, cancelable: true }),
  )
  expect(said).toEqual([])
  unsaved.value = false
  await flushPromises()
  expect(question()).toBeNull()
})

async function reason(about: string) {
  const wrapper = mount(ReasonStrip, {
    attachTo: document.body,
    global,
    props: {
      about,
      cancelLabel: 'Keep',
      confirmLabel: 'Go on',
      label: 'Reason',
      message: 'Sure?',
      missing: 'Say why.',
    },
  })
  mounted.push(wrapper)
  await flushPromises()
  const click = (name: string) =>
    present(
      wrapper.findAll('button').find((button) => button.text() === name),
      name,
    ).trigger('click')
  return { click, wrapper }
}

/** What the field holds when the same is asked again. */
async function askedAgain(about: string) {
  const { wrapper } = await reason(about)
  return (wrapper.get('textarea').element as HTMLTextAreaElement).value
}

describe('a reason left unsent', () => {
  it('stands in the field when the same is asked again, and nowhere else', async () => {
    const first = await reason('one block')
    await first.wrapper.get('textarea').setValue('No access to the stand')
    await first.wrapper.get('textarea').trigger('keydown', { key: 'Escape' })
    expect(first.wrapper.emitted('cancel')).toHaveLength(1)
    first.wrapper.unmount()

    expect(await askedAgain('one cancel')).toBe('')
    expect(await askedAgain('one block')).toBe('No access to the stand')
  })

  it('is gone once sent, and stays where the write was refused', async () => {
    const sent = await reason('two block')
    await sent.wrapper.get('textarea').setValue('Waiting for the key')
    await sent.click('Go on')
    sent.wrapper.unmount()
    expect(await askedAgain('two block')).toBe('')

    const refused = await reason('three block')
    await refused.wrapper.get('textarea').setValue('Waiting for the key')
    await refused.click('Go on')
    await refused.wrapper.setProps({ failure: 'The work was not changed.' as never })
    await refused.click('Keep')
    refused.wrapper.unmount()
    expect(await askedAgain('three block')).toBe('Waiting for the key')
  })
})
