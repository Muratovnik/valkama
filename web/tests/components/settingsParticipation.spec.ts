import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import readModel from '../fixtures/server/planning-read-model.json'
import { POINTS } from '../support/participationDouble.ts'
import { ATTACHED, mountTab, REFUSED, SPACE } from '../support/participationTab.ts'

const row = (wrapper: VueWrapper, key: string) => wrapper.get(`[data-participation-row="${key}"]`)
const checked = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key)
    .findAll('[role="radio"][aria-checked="true"]')
    .map((radio) => radio.text())
const radio = (wrapper: VueWrapper, key: string, name: string) => {
  const found = row(wrapper, key)
    .findAll('[role="radio"]')
    .find((candidate) => candidate.text() === name)
  if (found === undefined) throw new Error(`${key} has no «${name}»`)
  return found
}
/** Whether the row says the value is the space's own. */
const owned = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key).find('[data-part="own-mark"]').exists()
const giveBack = (wrapper: VueWrapper, key: string) =>
  row(wrapper, key).get('button[aria-label^="Use shared"]')
const apply = (wrapper: VueWrapper) =>
  row(wrapper, 'set').get('button[aria-describedby]').trigger('click')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the Participation tab', () => {
  it('distinguishes attached settings from the same key in the writable store', async () => {
    const { wrapper, writes, launches } = mountTab({})
    await flushPromises()
    expect(owned(wrapper, 'goal_close')).toBe(false)
    expect(checked(wrapper, 'launch')).toEqual(['From the space'])

    const days = () => row(wrapper, 'lease_quiet_days').get('input')
    await days().setValue('17')
    expect((days().element as HTMLInputElement).value).toBe('17')

    await wrapper.setProps({ space: ATTACHED })
    await flushPromises()
    expect(owned(wrapper, 'goal_close')).toBe(true)
    expect(checked(wrapper, 'goal_close')).toEqual(['Person'])
    expect((days().element as HTMLInputElement).value).toBe('3')
    expect(checked(wrapper, 'launch')).toEqual(['From the card’s project'])
    expect(wrapper.get('[role="status"]').text()).toContain('read-only')

    await giveBack(wrapper, 'goal_close').trigger('click')
    await radio(wrapper, 'launch', 'From the space').trigger('click')
    expect(writes).toEqual([])
    expect(launches).toEqual([])
  })

  it('keeps a late write and its failure with the original store', async () => {
    const { wrapper, held, writes } = mountTab({}, SPACE, { hold: true })
    await flushPromises()
    await radio(wrapper, 'finding', 'Agent').trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ space: SPACE, key: 'finding', value: 'agent' }])
    expect(held).toHaveLength(1)

    await wrapper.setProps({ space: ATTACHED })
    await flushPromises()
    held[0]?.release(REFUSED('The first store is busy.'))
    await flushPromises()
    expect(wrapper.text()).not.toContain('The first store is busy.')
    expect(checked(wrapper, 'goal_close')).toEqual(['Person'])
    expect(owned(wrapper, 'finding')).toBe(false)
    await wrapper.setProps({ space: SPACE })
    await flushPromises()
    expect(wrapper.text()).toContain('The first store is busy.')
  })

  it('says a failed read with no rows, and shows the rows once a retry reads them', async () => {
    const { wrapper } = mountTab({}, null, { failReads: 1 })
    await flushPromises()

    expect(wrapper.get('[role="alert"] h2').text()).toBe(
      'Could not read the participation settings.',
    )
    expect(wrapper.find('[role="alert"] .platform-state-reason').exists()).toBe(false)
    expect(wrapper.find('[data-participation-row]').exists()).toBe(false)

    await wrapper.get('.platform-state-retry').trigger('click')
    await flushPromises()

    expect(wrapper.text()).not.toContain('Could not read the participation settings.')
    expect(checked(wrapper, 'finding')).toEqual(['Person'])
  })

  it('with all spaces in the context bar shows the shared values, the default set and no launch place', async () => {
    const { wrapper } = mountTab({}, null)
    await flushPromises()

    expect(wrapper.get('[data-part="scope-note"]').text()).toContain('shared by all spaces')
    expect(checked(wrapper, 'set')).toEqual(['Default'])
    expect(checked(wrapper, 'finding')).toEqual(['Person'])
    expect(checked(wrapper, 'task_in_goal')).toEqual(['Agent'])
    expect(wrapper.find('[data-participation-row="launch"]').exists()).toBe(false)
  })

  it('previews changes and pins even matching rows only on apply', async () => {
    const { wrapper, writes, double } = mountTab({
      own: { '': { finding: 'agent', lease_quiet_days: 23 } },
      labels: { '': { map: { ready: true, description: 'Atlas' } } },
    })
    await flushPromises()
    await radio(wrapper, 'set', 'Default').trigger('click')
    const summary = row(wrapper, 'set')
    expect(summary.text()).toContain('Agent → Person')
    expect(summary.text()).toContain('including matches: 11')
    expect(summary.text()).toContain('Apply to space MAIN')
    expect(writes).toEqual([])
    expect(owned(wrapper, 'finding')).toBe(false)
    await apply(wrapper)
    await flushPromises()
    expect(writes).toEqual([{ space: SPACE, set: 'default' }])
    expect(owned(wrapper, 'finding')).toBe(true)
    expect(owned(wrapper, 'queue')).toBe(true)
    double.write({ space: null, key: 'queue', value: 'off' })
    const saved = double.read('MAIN')
    expect(saved.values.find((row) => row.key === 'queue')).toMatchObject({
      own: true,
      value: 'on',
      inherited: 'off',
    })
    expect(saved.values.find((row) => row.key === 'lease_quiet_days')).toMatchObject({
      own: false,
      value: 23,
    })
    expect(saved.labels).toMatchObject([
      { label: 'map', description: 'Atlas', own: { ready: false, description: false } },
    ])
  })

  it('applying a set shows every row with the value the set gives it, and writes the set', async () => {
    const { wrapper, writes } = mountTab({}, null, { hold: true })
    await flushPromises()

    await radio(wrapper, 'set', 'Minimal').trigger('click')
    expect(writes).toEqual([])
    await apply(wrapper)
    // Before the answer: every point is the set's at once.
    for (const key of POINTS) expect(checked(wrapper, key)).toEqual(['Agent'])
    expect(row(wrapper, 'queue').get('[role="switch"]').attributes('aria-checked')).toBe('true')
    await flushPromises()
    expect(writes).toEqual([{ space: null, set: 'minimal' }])

    await radio(wrapper, 'set', 'Manual work').trigger('click')
    await apply(wrapper)
    for (const key of POINTS) expect(checked(wrapper, key)).toEqual(['Person'])
    expect(row(wrapper, 'queue').get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(checked(wrapper, 'set')).toEqual(['Manual work'])
  })

  it('keeps a newer set while checking a lost answer', async () => {
    const { wrapper, writes, double, held } = mountTab({}, null, { hold: true })
    await flushPromises()
    await radio(wrapper, 'set', 'Minimal').trigger('click')
    await apply(wrapper)
    await flushPromises()
    double.write({ space: null, set: 'minimal' })
    await radio(wrapper, 'set', 'Manual work').trigger('click')
    await apply(wrapper)
    held[0].release({ body: {}, status: 200 })
    await flushPromises()
    expect(checked(wrapper, 'set')).toEqual(['Manual work'])
    held[1].release(REFUSED('Busy'))
    await flushPromises()
    expect(checked(wrapper, 'set')).toEqual(['Minimal'])
    expect(row(wrapper, 'set').get('[role="alert"]').text()).toBe('Not saved: Busy')
    expect(writes).toEqual([
      { space: null, set: 'minimal' },
      { space: null, set: 'manual' },
    ])
  })

  it('with rows that match no set chooses none and says the nearest and where it differs', async () => {
    const { wrapper } = mountTab({ own: { '': { finding: 'agent' } } }, null)
    await flushPromises()

    expect(checked(wrapper, 'set')).toEqual([])
    expect(row(wrapper, 'set').text()).toContain('Differs from “Default” in 1 row.')
    expect(wrapper.findAll('[data-preset-difference]')).toHaveLength(1)
    expect(row(wrapper, 'finding').get('[data-preset-difference]').text()).toBe(
      'In “Default”: Person',
    )
    await radio(wrapper, 'finding', 'Person').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'set')).toEqual(['Default'])
    expect(wrapper.findAll('[data-preset-difference]')).toHaveLength(0)
  })

  it('says what the two deciders mean once, over the rows and not under each of them', async () => {
    const { wrapper } = mountTab({}, null)
    await flushPromises()
    expect(wrapper.findAll('[data-part="deciders-note"]')).toHaveLength(1)
    for (const key of POINTS)
      expect(row(wrapper, key).find('.settings-row-hint').exists()).toBe(false)
  })

  it('shows what the triage reminder waits for only while it is on', async () => {
    const { wrapper } = mountTab({}, null)
    await flushPromises()
    const conditions = () =>
      ['triage_age_days', 'triage_count'].map((key) =>
        wrapper.find(`[data-participation-row="${key}"]`).exists(),
      )
    expect(conditions()).toEqual([true, true])
    await row(wrapper, 'triage_reminder').get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(conditions()).toEqual([false, false])
  })

  it('says what a set changes only once another is picked', async () => {
    const { wrapper } = mountTab({}, null)
    await flushPromises()
    const applying = () => row(wrapper, 'set').text().includes('Apply to shared values')
    expect(applying()).toBe(false)
    await radio(wrapper, 'set', 'Minimal').trigger('click')
    expect(applying()).toBe(true)
    await radio(wrapper, 'set', 'Default').trigger('click')
    expect(applying()).toBe(false)
  })

  it('in a space says of each row whether it inherits the shared value or holds its own', async () => {
    const { wrapper } = mountTab({ own: { MAIN: { goal_close: 'human' } } })
    await flushPromises()

    expect(wrapper.get('[data-part="scope-note"]').text()).toContain('values of space MAIN')
    expect(owned(wrapper, 'finding')).toBe(false)
    expect(checked(wrapper, 'finding')).toEqual(['Person'])

    expect(wrapper.findAll('[data-part="own-mark"]')).toHaveLength(1)
    expect(giveBack(wrapper, 'goal_close').text()).toBe('Use shared: Agent')
    expect(checked(wrapper, 'goal_close')).toEqual(['Person'])
    expect(row(wrapper, 'goal_close').get('.settings-row-label').text()).toBe('Closing a goal own')
  })

  it('overrides a row for the space and returns it to inheritance, each in one write', async () => {
    const { double, wrapper, writes } = mountTab({})
    await flushPromises()

    await radio(wrapper, 'finding', 'Agent').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'finding')).toEqual(['Agent'])
    expect(owned(wrapper, 'finding')).toBe(true)

    await giveBack(wrapper, 'finding').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'finding')).toEqual(['Person'])
    expect(owned(wrapper, 'finding')).toBe(false)
    expect(writes).toEqual([
      { space: SPACE, key: 'finding', value: 'agent' },
      { space: SPACE, key: 'finding', value: null },
    ])
    expect(double.read('MAIN').values.find((value) => value.key === 'finding')?.own).toBe(false)
  })

  it('checks a lost answer without treating the same inherited value as an override', async () => {
    const { wrapper, held, writes, double } = mountTab(
      { own: { MAIN: { finding: 'agent' } } },
      SPACE,
      { hold: true },
    )
    await flushPromises()
    await radio(wrapper, 'finding', 'Person').trigger('click')
    await flushPromises()
    // Lost, and the store gave the row back meanwhile: the same word, but inherited.
    double.write({ space: 'MAIN', key: 'finding', value: null })
    held[0].release({ body: {}, status: 200 })
    await flushPromises()
    expect(owned(wrapper, 'finding')).toBe(false)
    expect(row(wrapper, 'finding').get('[role="alert"]').text()).toContain('Not saved')
    await radio(wrapper, 'finding', 'Agent').trigger('click')
    await flushPromises()
    double.write({ space: 'MAIN', key: 'finding', value: 'agent' })
    held[1].release({ body: {}, status: 200 })
    await flushPromises()
    expect(checked(wrapper, 'finding')).toEqual(['Agent'])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(writes).toHaveLength(2)
  })

  it('resolves an uncertain change from the next row’s answer without replay', async () => {
    const { wrapper, held, writes, double, fetchMock } = mountTab({}, null, { hold: true })
    await flushPromises()
    await radio(wrapper, 'decision', 'Agent').trigger('click')
    await radio(wrapper, 'condition', 'Agent').trigger('click')
    await flushPromises()
    double.write({ space: null, key: 'decision', value: 'agent' })
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    held[0].release({ body: {}, status: 200 })
    await flushPromises()
    expect(row(wrapper, 'decision').get('[role="alert"]').text()).toContain('Could not verify')
    expect(checked(wrapper, 'condition')).toEqual(['Agent'])
    held[1].release()
    await flushPromises()
    expect(checked(wrapper, 'decision')).toEqual(['Agent'])
    expect(checked(wrapper, 'condition')).toEqual(['Agent'])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(writes.map((write) => write.key)).toEqual(['decision', 'condition'])
  })

  it('takes a refused change back with the reason under its row, and keeps another row’s change', async () => {
    const { wrapper, held, writes } = mountTab({}, null, { hold: true })
    await flushPromises()

    await radio(wrapper, 'decision', 'Agent').trigger('click')
    await radio(wrapper, 'condition', 'Agent').trigger('click')
    expect(checked(wrapper, 'decision')).toEqual(['Agent'])
    expect(checked(wrapper, 'condition')).toEqual(['Agent'])

    held[0]?.release(REFUSED('the listener is busy'))
    await flushPromises()
    // The second change waited beside the first rather than replacing it, and goes now.
    held[1]?.release()
    await flushPromises()

    expect(checked(wrapper, 'decision')).toEqual(['Person'])
    expect(row(wrapper, 'decision').get('[role="alert"]').text()).toBe(
      'Not saved: the listener is busy',
    )
    expect(checked(wrapper, 'condition')).toEqual(['Agent'])
    expect(row(wrapper, 'condition').find('[role="alert"]').exists()).toBe(false)
    expect(writes.map((write) => write.key)).toEqual(['decision', 'condition'])
  })

  it('saves a number on Enter, not on the Enter an input method takes to finish a word', async () => {
    const { wrapper, writes } = mountTab({}, null)
    await flushPromises()

    const field = row(wrapper, 'lease_quiet_days').get('input')
    await field.setValue('5')
    await field.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(writes).toEqual([])
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(writes).toEqual([{ space: null, key: 'lease_quiet_days', value: 5 }])
  })

  it('saves a label’s description on Enter, not on the Enter that finishes a composed word', async () => {
    const { wrapper, writes } = mountTab(
      { labels: { '': { bug: { ready: null, description: 'Broken' } } } },
      null,
    )
    await flushPromises()

    const field = wrapper.get('input[aria-label="Description of bug"]')
    await field.setValue('Something broken')
    await field.trigger('keydown', { key: 'Enter', isComposing: true })
    await flushPromises()
    expect(writes).toEqual([])
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(writes).toEqual([
      { space: null, label: 'bug', ready: null, description: 'Something broken' },
    ])
  })

  it.each([
    ['en', 'keydown', 'Enter a whole number from 1 to 60.', 'day'],
    ['en', 'focusout', 'Enter a whole number from 1 to 60.', 'day'],
    ['ru', 'focusout', 'Введите целое число от 1 до 60.', 'день'],
  ] as const)(
    'keeps an invalid number and its limits in %s on %s',
    async (locale, event, range, unit) => {
      const { wrapper, writes } = mountTab({}, null, { locale })
      await flushPromises()

      const field = row(wrapper, 'lease_quiet_days').get('input')
      await field.setValue('0')
      await field.trigger(event, { key: 'Enter' })
      await flushPromises()
      expect(writes).toEqual([])
      expect((field.element as HTMLInputElement).value).toBe('0')
      expect(field.attributes('aria-invalid')).toBe('true')
      expect(row(wrapper, 'lease_quiet_days').get('[role="alert"]').text()).toBe(range)

      await field.setValue('1')
      await field.trigger('focusout')
      await flushPromises()
      expect(writes).toEqual([{ space: null, key: 'lease_quiet_days', value: 1 }])
      expect(field.attributes('aria-invalid')).toBeUndefined()
      expect(row(wrapper, 'lease_quiet_days').get('[data-part="unit"]').text()).toBe(unit)
    },
  )
})

describe('the launch place', () => {
  it('reads back the launch place when the write answer was lost', async () => {
    const { wrapper, launches, fetchMock } = mountTab({}, SPACE, {
      launch: () => {
        fetchMock.mockResolvedValueOnce(
          Response.json({
            ...readModel,
            planning_space: { ...readModel.planning_space, launch_place: 'item_project' },
          }),
        )
        return { status: 200, body: {} }
      },
    })
    await flushPromises()
    await radio(wrapper, 'launch', 'From the card’s project').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'launch')).toEqual(['From the card’s project'])
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(launches).toHaveLength(1)
  })

  it('returns focus to Retry after a second failed launch read', async () => {
    const { wrapper, fetchMock } = mountTab({}, null)
    await flushPromises()
    const serve = fetchMock.getMockImplementation()
    if (!serve) throw new Error('Missing test server')
    fetchMock.mockImplementation((input, init) =>
      typeof input === 'string' && input.startsWith('/api/planning?')
        ? Promise.reject(new Error('offline'))
        : serve(input, init),
    )
    await wrapper.setProps({ space: SPACE })
    await flushPromises()
    const retry = row(wrapper, 'launch').get('button')
    const button = retry.element as HTMLElement
    button.focus()
    await retry.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(row(wrapper, 'launch').get('button').element)
    await row(wrapper, 'launch').get('button').trigger('click')
    const elsewhere = radio(wrapper, 'finding', 'Person').element as HTMLElement
    elsewhere.focus()
    await flushPromises()
    expect(document.activeElement).toBe(elsewhere)
    fetchMock.mockImplementation(serve)
    const last = row(wrapper, 'launch').get('button')
    const lastButton = last.element as HTMLElement
    lastButton.focus()
    await last.trigger('click')
    await flushPromises()
    expect(document.activeElement).toBe(radio(wrapper, 'launch', 'From the space').element)
  })

  it('is the space’s own record: its change writes the space, and its refusal takes back only it', async () => {
    const refusing = { now: false }
    const record = { ...readModel.planning_space, workflow: readModel.workflow }
    const { wrapper, launches } = mountTab({}, SPACE, {
      launch: () =>
        refusing.now
          ? REFUSED('launch_place must be space or item_project')
          : { status: 200, body: { ...record, launch_place: 'item_project' } },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Agent launch')
    expect(row(wrapper, 'launch').text()).toContain('Working folder')
    expect(checked(wrapper, 'launch')).toEqual(['From the space'])
    await radio(wrapper, 'launch', 'From the card’s project').trigger('click')
    await flushPromises()
    expect(launches).toEqual([{ author: 'user', space: SPACE, launch_place: 'item_project' }])
    expect(checked(wrapper, 'launch')).toEqual(['From the card’s project'])

    refusing.now = true
    await radio(wrapper, 'decision', 'Agent').trigger('click')
    await radio(wrapper, 'launch', 'From the space').trigger('click')
    await flushPromises()
    expect(checked(wrapper, 'launch')).toEqual(['From the card’s project'])
    expect(row(wrapper, 'launch').get('[role="alert"]').text()).toContain('launch_place must be')
    // The participation write beside it held.
    expect(owned(wrapper, 'decision')).toBe(true)
    expect(checked(wrapper, 'decision')).toEqual(['Agent'])
    expect(row(wrapper, 'decision').find('[role="alert"]').exists()).toBe(false)
  })
})
