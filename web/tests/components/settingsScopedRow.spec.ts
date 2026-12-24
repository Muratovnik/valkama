import { defineComponent, h, onMounted } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'

import SettingsScopeNote from '@/pages/settings/components/SettingsScopeNote.vue'
import SettingsScopedRow from '@/pages/settings/components/SettingsScopedRow.vue'
import { useStoredRecord } from '@/pages/settings/composables/useStoredRecord.ts'
import { presetOf } from '@/pages/settings/utils/settingPresets.ts'

import { messages, pluralRules } from '@/shared/i18n/index.ts'
import SegmentedControl from '@/shared/ui/SegmentedControl.vue'

type Decider = 'agent' | 'human'
interface RowProps {
  own: Decider | null
  scope: 'global' | 'space'
  inherited?: Decider
}

const LABEL = 'An aside found outside the goal'
const HINT = 'A person decides whether to do it.'
const WORDS: Record<Decider, string> = { agent: 'Agent', human: 'Human' }
const OWN_MARK = '[data-part="own-mark"]'
const GIVE_BACK = 'button[aria-label^="Use shared"]'
const DECIDERS = (['agent', 'human'] as const).map((value) => ({ value, label: WORDS[value] }))

function i18nIn(locale = 'en') {
  return createI18n({ legacy: false, locale, fallbackLocale: 'en', messages, pluralRules })
}

/** The «Agent | Human» choice a host draws in the row's slot, wired as the row asks. */
function deciderChoice(scope: {
  names: Record<string, string | undefined>
  value: unknown
  update: (value: Decider) => void
}) {
  return h(SegmentedControl<Decider>, {
    ...scope.names,
    'label': LABEL,
    'modelValue': scope.value as Decider | null,
    'options': DECIDERS,
    'onUpdate:modelValue': scope.update,
  })
}

function mountRow(props: Partial<RowProps>) {
  return mount(SettingsScopedRow<Decider>, {
    props: {
      label: LABEL,
      hint: HINT,
      scope: 'space',
      own: null,
      wordsOf: (value: Decider) => WORDS[value],
      ...props,
    },
    slots: { default: deciderChoice },
    global: { plugins: [i18nIn()] },
    attachTo: document.body,
  })
}

const checkedRadios = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[role="radio"][aria-checked="true"]').map((radio) => radio.text())

describe('SettingsScopedRow', () => {
  it('is a plain setting in the shared scope: the choice, named by the label and described by the hint', () => {
    const wrapper = mountRow({ scope: 'global', own: 'agent' })

    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(checkedRadios(wrapper)).toEqual(['Agent'])
    const group = wrapper.get('[role="radiogroup"]')
    const labelId = group.attributes('aria-labelledby') ?? ''
    const hintId = group.attributes('aria-describedby') ?? ''
    expect(wrapper.get(`[id="${labelId}"]`).text()).toBe(LABEL)
    expect(wrapper.get(`[id="${hintId}"]`).text()).toBe(HINT)
    expect(wrapper.text()).not.toContain('own')
  })

  it('stands on the shared value while a space inherits it, with nothing said about it', () => {
    const wrapper = mountRow({ inherited: 'human', own: null })

    expect(checkedRadios(wrapper)).toEqual(['Human'])
    expect(wrapper.find(OWN_MARK).exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(2)
    expect(wrapper.get('.settings-row-label').text()).toBe(LABEL)
  })

  it('takes a changed choice as the value of the space', async () => {
    const wrapper = mountRow({ inherited: 'human', own: null })

    await wrapper.get('[role="radio"][aria-checked="false"]').trigger('click')

    expect(wrapper.emitted('update:own')).toEqual([['agent']])
  })

  it('marks a value of the space quietly and says what the way back returns to', async () => {
    const wrapper = mountRow({ inherited: 'human', own: 'agent' })

    expect(checkedRadios(wrapper)).toEqual(['Agent'])
    expect(wrapper.get('.settings-row-label').text()).toBe(`${LABEL} own`)
    const back = wrapper.get(GIVE_BACK)
    expect(back.text()).toBe('Use shared: Human')
    expect(back.attributes('aria-label')).toBe(`Use shared: Human — ${LABEL}`)

    await back.trigger('click')
    expect(wrapper.emitted('update:own')).toEqual([[null]])
  })

  it('in Russian names its parts in Russian', () => {
    const wrapper = mount(SettingsScopedRow<Decider>, {
      props: { label: LABEL, hint: HINT, scope: 'space', inherited: 'human', own: 'agent' },
      global: { plugins: [i18nIn('ru')] },
    })
    expect(wrapper.get(OWN_MARK).text()).toBe('своё')
    expect(wrapper.get('button').text()).toBe('Вернуть общее: human')
  })
})

describe('SettingsScopedRow over the stored record', () => {
  type Record = { decides: Decider | null }

  it('ignores a stale read and a stale failure after a more recent answer', async () => {
    const reads: { reject: (error: Error) => void; resolve: (value: Record) => void }[] = []
    const stored = useStoredRecord<Record, 'decides'>({
      read: () => new Promise<Record>((resolve, reject) => reads.push({ resolve, reject })),
      write: (record) => Promise.resolve(record),
      failureText: () => 'Not saved',
    })
    const slow = stored.load()
    const recent = stored.load()
    reads[1].resolve({ decides: 'agent' })
    await recent
    reads[0].reject(new Error('stale failure'))
    await slow
    expect(stored.loadFailed.value).toBe(false)
    const refresh = stored.load()
    stored.put('decides', { decides: 'human' })
    await flushPromises()
    reads[2].resolve({ decides: 'agent' })
    await refresh
    expect(stored.record.value?.decides).toBe('human')
  })

  /** A host as the page will be: the row over `useStoredRecord`, its write held by the test. */
  function mountStored() {
    const writes: Record[] = []
    const answers: { reject: (error: Error) => void; resolve: (kept: Record) => void }[] = []
    const Host = defineComponent({
      setup() {
        const stored = useStoredRecord<Record, 'decides'>({
          read: () => Promise.resolve({ decides: 'agent' }),
          write: (record) => {
            writes.push(record)
            return new Promise<Record>((resolve, reject) => {
              answers.push({ resolve, reject })
            })
          },
          failureText: (error) => (error as Error).message,
        })
        onMounted(stored.load)
        return () =>
          stored.record.value &&
          h(
            SettingsScopedRow<Decider>,
            {
              'label': LABEL,
              'hint': HINT,
              'scope': 'space',
              'inherited': 'human',
              'own': stored.record.value.decides,
              'failure': stored.failureOf('decides'),
              'wordsOf': (value: Decider) => WORDS[value],
              'onUpdate:own': (decides: Decider | null) => {
                stored.put('decides', { decides })
              },
            },
            { default: deciderChoice },
          )
      },
    })
    const wrapper = mount(Host, { global: { plugins: [i18nIn()] }, attachTo: document.body })
    return { wrapper, writes, answers }
  }

  it('takes a refused change back to the confirmed value, says why under the row and keeps the focus on the choice', async () => {
    const { wrapper, writes, answers } = mountStored()
    await flushPromises()
    const agent = wrapper.get<HTMLButtonElement>('[role="radio"][aria-checked="true"]')
    agent.element.focus()

    await agent.trigger('keydown', { key: 'ArrowRight' })
    expect(writes).toEqual([{ decides: 'human' }])
    expect(checkedRadios(wrapper)).toEqual(['Human'])
    // The write is out and nothing is disabled, so the keyboard keeps its place.
    expect(wrapper.findAll<HTMLButtonElement>('button').every((b) => !b.element.disabled)).toBe(
      true,
    )

    answers[0]?.reject(new Error('the listener is gone'))
    await flushPromises()

    expect(checkedRadios(wrapper)).toEqual(['Agent'])
    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toBe('the listener is gone')
    const group = wrapper.get('[role="radiogroup"]').element
    expect(group.compareDocumentPosition(alert.element) & Node.DOCUMENT_POSITION_FOLLOWING).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(group.contains(document.activeElement)).toBe(true)
  })

  it('writes the way back to the shared value as one record, and a refusal keeps the own one', async () => {
    const { wrapper, writes, answers } = mountStored()
    await flushPromises()

    const back = wrapper.get<HTMLButtonElement>(GIVE_BACK)
    back.element.focus()
    await back.trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ decides: null }])
    expect(checkedRadios(wrapper)).toEqual(['Human'])
    expect(wrapper.find(OWN_MARK).exists()).toBe(false)
    // The button left with the value it gave back, and the keyboard goes on from the choice.
    expect(document.activeElement).toBe(wrapper.get('[role="radio"][aria-checked="true"]').element)

    answers[0]?.reject(new Error('refused'))
    await flushPromises()
    expect(wrapper.find(OWN_MARK).exists()).toBe(true)
    expect(checkedRadios(wrapper)).toEqual(['Agent'])
    expect(wrapper.get('[role="alert"]').text()).toBe('refused')
  })

  it('a confirmed change clears the reason the last one gave', async () => {
    const { wrapper, answers } = mountStored()
    await flushPromises()
    await wrapper.get(GIVE_BACK).trigger('click')
    answers[0]?.reject(new Error('refused'))
    await flushPromises()

    await wrapper.get(GIVE_BACK).trigger('click')
    answers[1]?.resolve({ decides: null })
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.find(OWN_MARK).exists()).toBe(false)
  })
})

describe('the preset row', () => {
  type Preset = 'minimal' | 'default' | 'maximal' | 'manual'
  const PRESETS: Record<Preset, Record<string, Decider>> = {
    minimal: { aside: 'agent', goal: 'agent', task: 'agent' },
    default: { aside: 'human', goal: 'human', task: 'agent' },
    maximal: { aside: 'human', goal: 'agent', task: 'agent' },
    manual: { aside: 'human', goal: 'human', task: 'human' },
  }
  const NAMES: Record<Preset, string> = {
    minimal: 'Minimal',
    default: 'Default',
    maximal: 'Maximal',
    manual: 'Manual work',
  }

  function mountPresets(values: Record<string, Decider>) {
    const comparison = presetOf(values, PRESETS)
    const count = comparison?.count ?? 0
    const preset = count === 0 ? (comparison?.nearest ?? null) : null
    const hint = preset === null ? `Differs in ${count}.` : `The ${NAMES[preset]} set.`
    return mount(SettingsScopedRow<Preset>, {
      props: { label: 'Set', hint, scope: 'global', own: preset },
      slots: {
        default: (scope: {
          names: Record<string, string | undefined>
          value: Preset | null
          update: (value: Preset) => void
        }) =>
          h(SegmentedControl<Preset>, {
            ...scope.names,
            'label': 'Set',
            'modelValue': scope.value,
            'options': (Object.keys(NAMES) as Preset[]).map((value) => ({
              value,
              label: NAMES[value],
            })),
            'onUpdate:modelValue': scope.update,
          }),
      },
      global: { plugins: [i18nIn()] },
    })
  }

  it('chooses no set when the rows match none, says how far they are from the nearest, and offers no «Custom» segment', async () => {
    const wrapper = mountPresets({ aside: 'agent', goal: 'human', task: 'human' })

    expect(checkedRadios(wrapper)).toEqual([])
    expect(wrapper.findAll('[role="radio"]').map((radio) => radio.text())).toEqual([
      'Minimal',
      'Default',
      'Maximal',
      'Manual work',
    ])
    expect(wrapper.get('.settings-row-hint').text()).toBe('Differs in 1.')

    await wrapper.findAll('[role="radio"]')[0]?.trigger('click')
    expect(wrapper.emitted('update:own')).toEqual([['minimal']])
  })

  it('chooses the set the rows are', () => {
    const wrapper = mountPresets({ aside: 'human', goal: 'human', task: 'agent' })
    expect(checkedRadios(wrapper)).toEqual(['Default'])
    expect(wrapper.get('.settings-row-hint').text()).toBe('The Default set.')
  })
})

describe('presetOf', () => {
  const PRESETS = {
    agents: { a: 'agent', b: 'agent', c: 'agent', d: 'agent' },
    people: { a: 'human', b: 'human', c: 'human', d: 'human' },
  }

  it('names the nearest preset and the expected value of each differing row', () => {
    expect(presetOf({ a: 'human', b: 'human', c: 'agent', d: 'agent' }, PRESETS)).toEqual({
      count: 2,
      expected: { a: 'agent', b: 'agent' },
      nearest: 'agents',
    })
    expect(presetOf({ a: 'human', b: 'human', c: 'human', d: 'agent' }, PRESETS)).toEqual({
      count: 1,
      expected: { d: 'human' },
      nearest: 'people',
    })
    expect(presetOf({ a: 'human', b: 'human', c: 'human', d: 'human' }, PRESETS)).toEqual({
      count: 0,
      expected: {},
      nearest: 'people',
    })
  })

  it('counts a setting the group lacks as differing', () => {
    expect(presetOf({ a: 'agent', b: 'agent', c: 'agent' }, PRESETS)).toEqual({
      count: 1,
      expected: { d: 'agent' },
      nearest: 'agents',
    })
  })
})

describe('SettingsScopeNote', () => {
  it.each([
    [
      'ALPHA',
      'These are the values of space ALPHA. A row not marked “own” follows the shared value.',
    ],
    [null, 'These values are shared by all spaces. To set one space’s, choose it at the top.'],
  ])('says whose values stand under it with %s chosen, and offers no choice', (space, words) => {
    const wrapper = mount(SettingsScopeNote, {
      props: { space },
      global: { plugins: [i18nIn()] },
    })
    expect(wrapper.get('[data-part="scope-note"]').text()).toBe(words)
    expect(wrapper.find('[role="radiogroup"]').exists()).toBe(false)
  })
})
