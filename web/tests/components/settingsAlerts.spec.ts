import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SettingsAlerts from '@/pages/settings/components/SettingsAlerts.vue'

import { messages } from '@/shared/i18n/index.ts'
import SelectionControl from '@/shared/ui/SelectionControl.vue'

import { answerIn } from '../support/failureAnswer.ts'
import { mountAlerts, serve, STORED } from '../support/settingsAlerts.ts'
import { groupHeads } from '../support/settingsGroups.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SettingsAlerts settings', () => {
  it.each(['generic', 'title', 'prompt'] as const)(
    'shows the lock screen disclosures for %s',
    async (content) => {
      serve({ initial: { ...STORED, content } })
      const wrapper = await mountAlerts()
      const examples = wrapper.get('.settings-alerts-examples').text()
      expect(examples).toContain('Valkama: your answer is needed')
      expect(examples.includes('DEMO-7 · Update the map')).toBe(content !== 'generic')
      expect(examples.includes('Include the new trail?')).toBe(content === 'prompt')
      expect(examples).toContain('Nova quota passed 75%')
      expect(examples).toContain('78% used · resets at 18:00')
      expect(examples.includes('Atlas')).toBe(content !== 'generic')
    },
  )

  it.each([true, false])(
    'saves only the new language (settings still loading: %s)',
    async (holdSettings) => {
      const { held, writes } = serve({ holdSettings })
      const wrapper = await mountAlerts()
      await wrapper.setProps({ locale: 'ru' })
      if (holdSettings) expect(writes).toEqual([])
      held[0]?.release()
      await flushPromises()
      expect(writes).toEqual([{ locale: 'ru' }])
    },
  )

  it('writes only one event even if this window speaks a different language', async () => {
    const { writes } = serve()
    const wrapper = await mountAlerts('ru')

    await wrapper.findAll('input[type="checkbox"]')[1]?.setValue(true)
    await flushPromises()

    expect(writes).toEqual([{ events: { review: true } }])
  })

  it.each(['first', 'last'])(
    'keeps text hidden when a stale window changes language %s and another event',
    async (language) => {
      const { writes, current } = serve({ initial: { ...STORED, content: 'prompt' } })
      const privacy = await mountAlerts()
      const other = await mountAlerts()
      if (language === 'first') await other.setProps({ locale: 'ru' })
      await flushPromises()
      privacy.getComponent(SelectionControl).vm.$emit('update:modelValue', 'generic')
      await privacy.findAll('input[type="checkbox"]')[1]?.setValue(true)
      await flushPromises()
      if (language === 'last') await other.setProps({ locale: 'ru' })
      await other.findAll('input[type="checkbox"]')[2]?.setValue(true)
      await flushPromises()
      expect(writes).toHaveLength(4)
      expect(current()).toEqual({
        ...STORED,
        content: 'generic',
        locale: 'ru',
        events: { ...STORED.events, review: true, launchFailed: true },
      })
      const reopened = await mountAlerts()
      expect(reopened.getComponent(SelectionControl).props('modelValue')).toBe('generic')
      expect(reopened.text()).not.toContain('Windows notification history')
      expect(writes).toHaveLength(4)
    },
  )

  // No paragraph stands over the group: what the switch does not show is its detail hint.
  it.each([
    [
      'en',
      'Windows can show notifications for the selected events even when Valkama is closed. Clicking a work item notification opens its card.',
    ],
    [
      'ru',
      'Windows может показывать оповещения о выбранных событиях даже при закрытом окне Valkama. Клик по оповещению о задаче открывает её карточку.',
    ],
  ])(
    'says on the switch that a notification comes with the window closed (%s)',
    async (locale, words) => {
      serve()
      const wrapper = await mountAlerts(locale)
      const toggle = wrapper.get('[role="switch"]')
      expect(toggle.attributes('data-tooltip')).toBe(words)
      expect(toggle.attributes('data-tooltip-kind')).toBe('detail')
      // On the switch, and in no paragraph under the group's heading.
      expect(groupHeads(wrapper)).toHaveLength(1)
      for (const head of groupHeads(wrapper)) expect(head.said).toBe(head.heading)
      expect(wrapper.text()).not.toContain(words)
    },
  )

  it('compares saved event choices after reopening with notifications disabled', async () => {
    serve()
    const wrapper = await mountAlerts()
    const notes = (page: typeof wrapper) =>
      page.findAll('.settings-alerts-note').map((note) => note.text())
    expect(notes(wrapper)).toEqual(['', 'Default: On', '', 'Default: On'])
    await wrapper.findAll('input[type="checkbox"]')[1].setValue(true)
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    wrapper.unmount()
    const reopened = await mountAlerts()
    expect(reopened.get('.settings-row-default').text()).toBe('Default: On')
    expect(notes(reopened)).toEqual([
      'Saved: On',
      'Saved: On',
      'Saved: Off',
      'Saved: Off · Default: On',
    ])
    await reopened.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(notes(reopened)).toEqual(['', '', '', 'Default: On'])
  })

  it('clears every box with the master switch and brings the choices back', async () => {
    const { writes } = serve()
    const wrapper = await mountAlerts()
    const boxes = () => wrapper.findAll<HTMLInputElement>('input[type="checkbox"]')
    expect(boxes().map((box) => box.element.checked)).toEqual([true, false, false, false])

    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(boxes().map((box) => box.element.checked)).toEqual([false, false, false, false])
    expect(boxes().every((box) => box.element.disabled)).toBe(true)
    expect(writes.at(-1)).toEqual({ enabled: false })

    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(boxes().map((box) => box.element.checked)).toEqual([true, false, false, false])
    expect(boxes().every((box) => !box.element.disabled)).toBe(true)
  })

  it('puts the old value back when a write fails, and says why beside that row', async () => {
    const { held } = serve({ holdWrites: true })
    const wrapper = await mountAlerts()

    const review = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]')[1]
    await review?.setValue(true)
    expect(review?.element.checked).toBe(true)
    await flushPromises()
    held[0]?.release({
      body: { error: { code: 'refused', message: 'the store is read-only' } },
      status: 400,
    })
    await flushPromises()

    expect(review?.element.checked).toBe(false)
    const group = wrapper.get('[role="group"]')
    expect(group.get('[role="alert"]').text()).toBe('Not saved: The service refused this action')
    expect(answerIn(group)).toBe('the store is read-only')
    expect(wrapper.findAll('[role="alert"]')).toHaveLength(1)
  })

  it('lets a press through during a write and never lands an older record last', async () => {
    const { held, writes } = serve({ holdWrites: true })
    const wrapper = await mountAlerts()
    const boxes = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]')

    await boxes[1]?.setValue(true)
    await flushPromises()
    await boxes[2]?.setValue(true)
    await boxes[0]?.setValue(false)
    await flushPromises()
    // One write is out. Each other event keeps its own place in the queue.
    expect(writes).toHaveLength(1)

    held[0]?.release()
    await flushPromises()
    expect(writes).toHaveLength(2)
    expect(writes[1]).toEqual({ events: { launchFailed: true } })
    held[1]?.release()
    await flushPromises()
    expect(writes[2]).toEqual({ events: { question: false } })
    held[2]?.release()
    await flushPromises()
    expect(boxes.map((box) => box.element.checked)).toEqual([false, true, true, false])
  })

  it('does not take a change back for a write a newer one has replaced', async () => {
    const { held } = serve({ holdWrites: true })
    const wrapper = await mountAlerts()
    const boxes = wrapper.findAll<HTMLInputElement>('input[type="checkbox"]')

    await boxes[1]?.setValue(true)
    await flushPromises()
    await boxes[1]?.setValue(false)
    await boxes[1]?.setValue(true)
    held[0]?.release({ body: {}, status: 500 })
    await flushPromises()
    expect(boxes[1]?.element.checked).toBe(true)
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    held[1]?.release()
    await flushPromises()
    expect(boxes.map((box) => box.element.checked)).toEqual([true, true, false, false])
  })

  it('keeps a late refusal and the confirmed language when returning to the panel', async () => {
    const { writes, held } = serve({ holdWrites: true })
    const wrapper = mount(
      {
        components: { SettingsAlerts },
        props: { show: Boolean, locale: String },
        template: '<SettingsAlerts v-if="show" :locale="locale" />',
      },
      {
        props: { show: true, locale: 'en' },
        global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
      },
    )
    await flushPromises()
    const behind = () => wrapper.find('[data-alert-row="language"]')
    expect(behind().exists()).toBe(false)
    await wrapper.setProps({ locale: 'ru' })
    await wrapper.setProps({ show: false })
    held[0]?.release({ body: { error: 'read-only' }, status: 400 })
    await flushPromises()
    await wrapper.setProps({ show: true })
    await flushPromises()
    expect(answerIn(wrapper)).toBe('read-only')
    expect(behind().text()).toContain('Notifications are still in another language: English')
    await behind().get('button').trigger('click')
    expect(writes).toEqual([{ locale: 'ru' }, { locale: 'ru' }])
    held[1]?.release()
    await flushPromises()
    expect(behind().exists()).toBe(false)
  })

  it('shows the confirmed language after a refusal and retries only the language', async () => {
    const { writes, held } = serve({ holdWrites: true })
    const wrapper = await mountAlerts()
    await wrapper.setProps({ locale: 'ru' })
    await flushPromises()
    held[0]?.release({ body: { error: 'read-only' }, status: 400 })
    await flushPromises()
    expect(answerIn(wrapper)).toBe('read-only')
    const behind = wrapper.get('[data-alert-row="language"]')
    expect(behind.text()).toContain('Notifications are still in another language: English')
    await behind.get('button').trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ locale: 'ru' }, { locale: 'ru' }])
    held[1]?.release()
    await flushPromises()
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('rereads an unreadable write without sending the change twice', async () => {
    let reads = 0
    const { writes, held } = serve({
      holdWrites: true,
      settings: () => ({ body: reads++ ? { ...STORED, content: 'generic' } : STORED }),
    })
    const wrapper = await mountAlerts()
    wrapper.getComponent(SelectionControl).vm.$emit('update:modelValue', 'generic')
    await flushPromises()
    held[0]?.release({ body: {} })
    await flushPromises()
    expect(reads).toBe(2)
    expect(writes).toEqual([{ content: 'generic' }])
    expect(wrapper.getComponent(SelectionControl).props('modelValue')).toBe('generic')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('clears an unverified content warning when a language answer confirms both rows', async () => {
    let reads = 0
    const { writes, held } = serve({
      holdWrites: true,
      settings: () => ({ body: reads++ ? {} : STORED }),
    })
    const wrapper = await mountAlerts()
    wrapper.getComponent(SelectionControl).vm.$emit('update:modelValue', 'generic')
    await flushPromises()
    held[0].release({ body: {} })
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain('Could not verify')
    await wrapper.setProps({ locale: 'ru' })
    await flushPromises()
    held[1].release({ body: { ...STORED, content: 'generic', locale: 'ru' } })
    await flushPromises()
    expect(writes).toEqual([{ content: 'generic' }, { locale: 'ru' }])
    expect(wrapper.getComponent(SelectionControl).props('modelValue')).toBe('generic')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
  })

  it('stores the chosen content and warns where the text of a question will stay', async () => {
    const { writes } = serve()
    const wrapper = await mountAlerts()
    expect(wrapper.text()).not.toContain('Windows notification history')

    wrapper.getComponent(SelectionControl).vm.$emit('update:modelValue', 'prompt')
    await flushPromises()

    expect(writes.at(-1)).toMatchObject({ content: 'prompt' })
    expect(wrapper.text()).toContain('Windows notification history')
  })

  it('offers a retry when the settings cannot be read', async () => {
    let broken = true
    serve({ settings: () => (broken ? { body: {}, status: 500 } : { body: STORED }) })
    const wrapper = await mountAlerts()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Could not read the notification settings.',
    )
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)

    broken = false
    await wrapper.get('.platform-state-retry').trigger('click')
    await flushPromises()
    expect(wrapper.find('[role="switch"]').exists()).toBe(true)
  })
})
