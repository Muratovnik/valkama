import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

import { mountTab, REFUSED, SPACE } from '../support/participationTab.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('label rules', () => {
  it('orders rules in the language of the open tab', async () => {
    const rule = { ready: true, description: null }
    const { wrapper } = mountTab(
      { labels: { '': { apple: rule, яблоко: rule, ёлка: rule } } },
      null,
      { locale: 'ru' },
    )
    await flushPromises()
    expect(
      wrapper
        .findAll('[data-participation-label]')
        .map((row) => row.attributes('data-participation-label')),
    ).toEqual(['ёлка', 'яблоко', 'apple'])
  })

  const FLOW = { labels: { '': { flow: { ready: true, description: 'The main line of work' } } } }

  it('keeps a refused new label and its reason and can retry the same label', async () => {
    const { wrapper, held, writes } = mountTab(FLOW, null, { hold: true })
    await flushPromises()
    wrapper.getComponent(SearchCombobox).vm.$emit('update:modelValue', ['docs'])
    await flushPromises()
    held[0]?.release(REFUSED('The store is busy.'))
    await flushPromises()

    const failed = wrapper.get('[data-participation-label="docs"]')
    expect(failed.text()).toContain('docs')
    expect(failed.get('[role="alert"]').text()).toBe('Not saved: The store is busy.')
    await failed.get('button').trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      { space: null, label: 'docs', ready: true, description: null },
      { space: null, label: 'docs', ready: true, description: null },
    ])
    held[1]?.release()
    await flushPromises()
    expect(
      wrapper
        .get('[data-participation-label="docs"]')
        .get('[role="switch"]')
        .attributes('aria-checked'),
    ).toBe('true')
  })

  it.each([
    ['en', 'Not saved: The store is busy.'],
    ['ru', 'Не сохранено: The store is busy.'],
  ] as const)(
    'keeps a refused description beside the reason and retries on Enter in %s',
    async (locale, reason) => {
      const { wrapper, held, writes } = mountTab(FLOW, null, { hold: true, locale })
      await flushPromises()
      const flow = wrapper.get('[data-participation-label="flow"]')
      const field = () => flow.get<HTMLInputElement>('input')
      const description = 'Current work'
      const edit = { space: null, label: 'flow', ready: true, description }
      await field().setValue(' Current work ')
      await field().trigger('focusout')
      await flushPromises()
      expect(writes).toEqual([edit])
      held[0].release(REFUSED('The store is busy.'))
      await flushPromises()
      expect(flow.get('[role="alert"]').text()).toBe(reason)
      expect(field().element.value).toBe(' Current work ')
      expect(flow.text()).toContain('The main line of work')

      await field().trigger('keydown', { key: 'Enter' })
      await flushPromises()
      expect(writes).toEqual([edit, edit])
      held[1].release()
      await flushPromises()
      expect(flow.find('[role="alert"]').exists()).toBe(false)
      expect(flow.text()).toContain(description)
      expect(field().element.value).toBe(description)
    },
  )

  it('keeps newer typing when a lost description answer is confirmed by a read', async () => {
    const { wrapper, double, held, writes } = mountTab(FLOW, null, { hold: true })
    await flushPromises()
    const flow = wrapper.get('[data-participation-label="flow"]')
    const field = flow.get<HTMLInputElement>('input')
    await field.setValue('Saved')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await field.setValue('Next draft')
    double.write({ space: null, label: 'flow', ready: true, description: 'Saved' })
    held[0].release({ body: {}, status: 200 })
    await flushPromises()
    expect(field.element.value).toBe('Next draft')
    expect(flow.text()).toContain('Saved')
    expect(flow.find('[role="alert"]').exists()).toBe(false)
    expect(writes).toHaveLength(1)
  })

  it('keeps a refused description across a successful change of readiness', async () => {
    const { wrapper, held, writes } = mountTab(FLOW, null, { hold: true })
    await flushPromises()
    const flow = wrapper.get('[data-participation-label="flow"]')
    const field = () => flow.get<HTMLInputElement>('input')
    await field().setValue(' Retry this ')
    await field().trigger('focusout')
    await flushPromises()
    held[0].release(REFUSED('Busy'))
    await flushPromises()
    await flow.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(writes[1]).toMatchObject({ ready: false, description: 'The main line of work' })
    held[1].release()
    await flushPromises()
    expect(field().element.value).toBe(' Retry this ')
    await field().trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(writes[2]).toMatchObject({ ready: false, description: 'Retry this' })
    held[2].release()
    await flushPromises()
    expect(field().element.value).toBe('Retry this')
  })

  it('keeps newer typing when the previous description fails', async () => {
    const { wrapper, held, writes } = mountTab(FLOW, null, { hold: true })
    await flushPromises()
    const flow = wrapper.get('[data-participation-label="flow"]')
    const field = flow.get<HTMLInputElement>('input')
    await field.setValue('First')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    await field.setValue('Second')
    held[0].release(REFUSED('Busy'))
    await flushPromises()
    expect(field.element.value).toBe('Second')
    await field.trigger('focusout')
    await flushPromises()
    expect(writes).toEqual([
      { space: null, label: 'flow', ready: true, description: 'First' },
      { space: null, label: 'flow', ready: true, description: 'Second' },
    ])
    held[1].release()
    await flushPromises()
    expect(flow.text()).toContain('Second')
  })

  it('keeps an existing rule when its name is entered again', async () => {
    const { wrapper, writes } = mountTab(FLOW, null)
    await flushPromises()
    const picker = wrapper.getComponent(SearchCombobox)
    expect(picker.props()).toMatchObject({
      options: expect.arrayContaining([expect.objectContaining({ value: 'flow', disabled: true })]),
    })
    picker.vm.$emit('update:modelValue', [' flow '])
    await flushPromises()
    expect(writes).toEqual([])
    expect(wrapper.get('[data-participation-label="flow"]').text()).toContain(
      'The main line of work',
    )
    picker.vm.$emit('update:modelValue', ['docs'])
    await flushPromises()
    expect(writes).toEqual([{ space: null, label: 'docs', ready: true, description: null }])
  })

  it('reads a label’s rule and changes it in the shared scope', async () => {
    const { wrapper, writes } = mountTab(FLOW, null)
    await flushPromises()

    const flow = wrapper.get('[data-participation-label="flow"]')
    expect(flow.text()).toContain('The main line of work')
    await flow.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(writes).toEqual([
      { space: null, label: 'flow', ready: false, description: 'The main line of work' },
    ])
    expect(flow.get('[role="switch"]').attributes('aria-checked')).toBe('false')
  })

  it('removes a shared rule with the answer, and keeps a refused one with the reason under it', async () => {
    const DOCS = { docs: { ready: null, description: 'Documents' } }
    const rules = { labels: { '': { ...FLOW.labels[''], ...DOCS } } }
    const { wrapper, held, writes } = mountTab(rules, null, { hold: true })
    await flushPromises()
    const ruleRow = (label: string) => wrapper.find(`[data-participation-label="${label}"]`)
    const removeOf = (label: string) =>
      ruleRow(label).get(`button[aria-label="Remove the rule of ${label}"]`)

    const flowRemove = removeOf('flow')
    ;(flowRemove.element as HTMLElement).focus()
    await flowRemove.trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ space: null, label: 'flow', ready: null, description: null }])
    // Until the answer the row stands as it was.
    expect(ruleRow('flow').exists()).toBe(true)
    held[0]?.release()
    await flushPromises()
    expect(ruleRow('flow').exists()).toBe(false)
    // The focus left with the row and goes to the one field that adds a rule.
    expect(wrapper.findAll('input[role="combobox"]')).toHaveLength(1)
    expect(document.activeElement).toBe(wrapper.get('input[role="combobox"]').element)

    await removeOf('docs').trigger('click')
    held[1]?.release(REFUSED('the store is busy'))
    await flushPromises()
    expect(ruleRow('docs').text()).toContain('Documents')
    expect(ruleRow('docs').get('[role="alert"]').text()).toBe('Not saved: the store is busy')
  })

  it('in a space inherits the shared rule until it holds its own, and gives it back', async () => {
    const { wrapper, writes } = mountTab(FLOW)
    await flushPromises()

    const flow = () => wrapper.get('[data-participation-label="flow"]')
    expect(flow().text()).toContain('Shared: Ready at once')
    // A space gives a rule back through «Own value»; «Remove rule» is the shared scope's.
    expect(flow().find('button[aria-label^="Remove the rule"]').exists()).toBe(false)
    await flow().get('[role="switch"][aria-label^="Own value"]').trigger('click')
    await flushPromises()
    await flow().get('[role="switch"][aria-label^="Ready at once"]').trigger('click')
    await flushPromises()
    await flow().get('[role="switch"][aria-label^="Own value"]').trigger('click')
    await flushPromises()

    // Owning the answer leaves the description to the shared rule: it is written null.
    expect(writes).toEqual([
      { space: SPACE, label: 'flow', ready: true, description: null },
      { space: SPACE, label: 'flow', ready: false, description: null },
      { space: SPACE, label: 'flow', ready: null, description: null },
    ])
    expect(flow().text()).toContain('Shared: Ready at once')
  })

  it('in a space changes «ready» alone and leaves the description inherited', async () => {
    const { double, wrapper, writes } = mountTab({
      labels: { ...FLOW.labels, MAIN: { flow: { ready: true, description: null } } },
    })
    await flushPromises()

    const flow = () => wrapper.get('[data-participation-label="flow"]')
    await flow().get('[role="switch"][aria-label^="Ready at once"]').trigger('click')
    await flushPromises()

    expect(writes).toEqual([{ space: SPACE, label: 'flow', ready: false, description: null }])
    // After the answer the space holds the answer and still reads the shared description.
    expect(
      flow().get('[role="switch"][aria-label^="Ready at once"]').attributes('aria-checked'),
    ).toBe('false')
    expect((flow().get('input').element as HTMLInputElement).value).toBe('The main line of work')
    const read = double.read('MAIN').labels.find((rule) => rule.label === 'flow')
    expect(read?.own).toEqual({ ready: true, description: false })

    // A description of the space's own is written with the answer the space already holds.
    await flow().get('input').setValue('Ours')
    await flow().get('input').trigger('focusout')
    await flushPromises()
    expect(writes.at(-1)).toEqual({
      space: SPACE,
      label: 'flow',
      ready: false,
      description: 'Ours',
    })
  })

  it('in a space changes the description alone and leaves «ready» inherited', async () => {
    const { wrapper, writes } = mountTab({
      labels: { ...FLOW.labels, MAIN: { flow: { ready: null, description: 'Ours' } } },
    })
    await flushPromises()

    const flow = () => wrapper.get('[data-participation-label="flow"]')
    await flow().get('input').setValue('Ours, and more')
    await flow().get('input').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(writes).toEqual([
      { space: SPACE, label: 'flow', ready: null, description: 'Ours, and more' },
    ])
    expect(
      flow().get('[role="switch"][aria-label^="Ready at once"]').attributes('aria-checked'),
    ).toBe('true')
  })
})
