import { ref } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

import { deferred } from '../fixtures/workItem.ts'
import { answerIn } from '../support/failureAnswer.ts'
import { noticesSaid } from '../support/noticesSaid.ts'
import { mountTab, REFUSED, SPACE, spaceRead } from '../support/participationTab.ts'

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
    expect(failed.get('[role="alert"]').text()).toBe('Not saved: The service refused this action')
    expect(answerIn(failed)).toBe('The store is busy.')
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
    ['en', 'Not saved: The service refused this action'],
    ['ru', 'Не сохранено: Сервис отклонил действие'],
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
      expect(answerIn(flow)).toBe('The store is busy.')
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
    const { said, provide } = noticesSaid()
    const { wrapper, held, writes } = mountTab(rules, null, { hold: true, provide })
    await flushPromises()
    const ruleRow = (label: string) => wrapper.find(`[data-participation-label="${label}"]`)
    const removeOf = (label: string) =>
      ruleRow(label).get(`button[aria-label="Remove the rule of ${label}"]`)

    const flowRemove = removeOf('flow')
    ;(flowRemove.element as HTMLElement).focus()
    await flowRemove.trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ space: null, label: 'flow', ready: null, description: null }])
    // Until the answer the row stands as it was, and nothing says that it is gone.
    expect(ruleRow('flow').exists()).toBe(true)
    expect(said).toEqual([])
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
    expect(ruleRow('docs').get('[role="alert"]').text()).toBe(
      'Not saved: The service refused this action',
    )
    expect(answerIn(ruleRow('docs'))).toBe('the store is busy')

    // The rule taken away comes back whole from its notice; the refused one is not said to be gone.
    expect(said.map(({ message }) => message)).toEqual(['The rule of flow is removed'])
    said[0]?.action?.run()
    await flushPromises()
    expect(writes.at(-1)).toEqual({ space: null, label: 'flow', ...FLOW.labels[''].flow })
  })

  it('in a space inherits the shared rule until it holds its own, and gives it back', async () => {
    const { wrapper, writes } = mountTab(FLOW)
    await flushPromises()

    const flow = () => wrapper.get('[data-participation-label="flow"]')
    const ready = () =>
      flow().get('[role="switch"][aria-label^="Ready at once"]').attributes('aria-checked')
    expect(ready()).toBe('true')
    // «Remove rule» is the shared scope's: a space gives a rule back.
    expect(flow().find('button[aria-label^="Remove the rule"]').exists()).toBe(false)
    expect(flow().find('button[aria-label^="Use shared"]').exists()).toBe(false)
    await flow().get('[role="switch"][aria-label^="Ready at once"]').trigger('click')
    await flushPromises()
    expect(ready()).toBe('false')
    expect(flow().get('button[aria-label^="Use shared"]').text()).toBe('Use shared: Ready at once')
    await flow().get('button[aria-label^="Use shared"]').trigger('click')
    await flushPromises()

    // Owning the answer leaves the description to the shared rule: it is written null.
    expect(writes).toEqual([
      { space: SPACE, label: 'flow', ready: false, description: null },
      { space: SPACE, label: 'flow', ready: null, description: null },
    ])
    expect(ready()).toBe('true')
  })

  // Its words are typed by hand, and the press that gives the shared rule back stands beside the
  // switch. The tab may show another scope by the time the notice is answered.
  it('in a space brings its own rule back whole, whichever scope is on show by then', async () => {
    const own = { ready: false, description: 'Ours' }
    const { said, provide } = noticesSaid()
    const { double, wrapper, writes } = mountTab(
      { labels: { ...FLOW.labels, MAIN: { flow: own } } },
      SPACE,
      { provide },
    )
    await flushPromises()
    const back = wrapper.get('[data-participation-label="flow"] button[aria-label^="Use shared"]')
    // The press takes both fields, so both are named: the words written here go too.
    expect(back.text()).toBe('Use shared: Ready at once, description')
    await back.trigger('click')
    await flushPromises()
    expect(said.map(({ message }) => message)).toEqual(['flow follows the shared rule again'])
    await wrapper.setProps({ space: null })
    await flushPromises()
    said[0]?.action?.run()
    await flushPromises()
    expect(writes.at(-1)).toEqual({ space: SPACE, label: 'flow', ...own })
    expect(double.read('MAIN').labels.find((rule) => rule.label === 'flow')).toMatchObject(own)
    expect(said).toHaveLength(1)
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
    // «Ready» is the shared one already: only the words go back.
    expect(flow().get('button[aria-label^="Use shared"]').text()).toBe('Use shared: description')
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

const NONE = 'Меток пока нет: введите метку целиком'
const WAIT = 'Загрузка'
const list = () => document.querySelector('[role="listbox"]')?.textContent?.trim()

/** The tab with the space's own read held, and its list of labels opened. */
async function openWhileRead() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
  const { promise, resolve } = deferred<{ body: unknown; status: number }>()
  const tab = mountTab({}, SPACE, { locale: 'ru', readSpace: () => promise })
  await flushPromises()
  const field = tab.wrapper.get<HTMLInputElement>('input[role="combobox"]')
  await field.trigger('click')
  await flushPromises()
  return { ...tab, field, answer: resolve }
}

/** The space as read, `labels` on its cards. */
const spaceWith = (labels: string[]) => ({
  status: 200,
  body: { ...spaceRead, labels: Object.fromEntries(labels.map((label) => [label, 1])) },
})

const framed = (key: string) => ({ planning_space: { ...spaceRead.planning_space, key } })

describe('the labels a rule is added from', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('says the wait once it has lasted, then offers what came with the typed words kept', async () => {
    const { wrapper, field, answer } = await openWhileRead()
    expect(list()).toBe('')
    await vi.advanceTimersByTimeAsync(500)
    expect(list()).toBe(WAIT)
    await field.setValue('plat')
    await flushPromises()
    // A label can be added whole while the rest are being read.
    expect(list()).toContain('Добавить «plat»')
    expect(list()).toContain(WAIT)

    answer(spaceWith(['platform']))
    await flushPromises()
    await vi.advanceTimersByTimeAsync(200)
    await flushPromises()
    expect(list()).toContain('platform')
    expect(list()).not.toContain(WAIT)
    expect(field.element.value).toBe('plat')
    wrapper.unmount()
  })

  it('says the labels could not be read, and still adds one typed whole', async () => {
    const { wrapper, field, answer, writes } = await openWhileRead()
    answer({ status: 503, body: { error: { code: 'unavailable', message: 'busy' } } })
    await flushPromises()
    expect(list()).toBe('Не удалось прочитать метки: введите метку целиком')
    await field.setValue('docs')
    await flushPromises()
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(writes).toMatchObject([{ label: 'docs', ready: true }])
    wrapper.unmount()
  })

  it('says there is none only once a space without labels has been read', async () => {
    const { wrapper, answer } = await openWhileRead()
    expect(list()).not.toContain(NONE)
    answer(spaceWith([]))
    await flushPromises()
    expect(list()).toBe(NONE)
    wrapper.unmount()
  })

  it('offers the labels of every space for a rule of all of them, the most used first', async () => {
    const used: Record<string, Record<string, number>> = {
      MAIN: { docs: 2, platform: 3 },
      NEXT: { docs: 4, search: 1 },
    }
    const spaces = ref(Object.keys(used).map((key) => ({ ...SPACE, space_key: key, name: key })))
    const { wrapper, fetchMock } = mountTab({}, null, {
      readSpace: (key) =>
        Promise.resolve({ status: 200, body: { ...spaceRead, ...framed(key), labels: used[key] } }),
      spaces,
    })
    await flushPromises()
    await wrapper.get('input[role="combobox"]').trigger('click')
    await flushPromises()
    const offered = [...document.querySelectorAll('[role="option"]')]
    expect(offered.map((option) => option.textContent?.trim())).toEqual([
      'docs',
      'platform',
      'search',
    ])

    // The list comes anew as its spaces change; what was read of them is not read again.
    const reads = () =>
      fetchMock.mock.calls.filter(
        ([url]) => typeof url === 'string' && url.startsWith('/api/planning/space?'),
      ).length
    expect(reads()).toBe(2)
    spaces.value = [...spaces.value]
    await flushPromises()
    expect(reads()).toBe(2)
    wrapper.unmount()
  })

  it('waits again for another space instead of offering the labels of the last one', async () => {
    const { wrapper, answer } = await openWhileRead()
    answer(spaceWith(['platform']))
    await flushPromises()
    expect(list()).toContain('platform')
    await wrapper.setProps({ space: { ...SPACE, space_key: 'NEXT' } })
    await flushPromises()
    await wrapper.get('input[role="combobox"]').trigger('click')
    await flushPromises()
    expect(list()).not.toContain('platform')
    wrapper.unmount()
  })
})
