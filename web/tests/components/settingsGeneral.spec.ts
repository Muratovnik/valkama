import { createPinia } from 'pinia'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SettingsGeneral from '@/pages/settings/components/SettingsGeneral.vue'

import { OPEN_PLACES } from '@/shared/api/openPlanModel.ts'
import { messages } from '@/shared/i18n/index.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import { placeIcon } from '@/shared/ui/placeIcon.ts'
import SelectionControl from '@/shared/ui/SelectionControl.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { groupHeads } from '../support/settingsGroups.ts'

const FALLBACK = 'Fallback client'
const OPENING_RULE = 'Opening rule'

function mountGeneral() {
  const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
  return mount(SettingsGeneral, {
    props: { locale: 'en' },
    // The alerts and quota groups have their own specs, their own reads and their own controls.
    global: {
      plugins: [createPinia(), i18n],
      stubs: { SettingsAlerts: true, SettingsQuota: true },
    },
  })
}

/** One of the group's selects, by its accessible name. */
function select(wrapper: ReturnType<typeof mountGeneral>, label: string) {
  const found = wrapper
    .findAllComponents(SelectionControl)
    .find((control) => control.props('label') === label)
  if (!found) throw new Error(`no select named ${label}`)
  return found
}

function values(wrapper: ReturnType<typeof mountGeneral>, label: string): string[] {
  return select(wrapper, label)
    .props('options')
    .map(({ value }) => value)
}

/** What `GET /api/open-places` says: everything is installed but what is named. */
function answerPlaces(missing: string[] = [], status = 200) {
  const places = Object.fromEntries(OPEN_PLACES.map((place) => [place, !missing.includes(place)]))
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ places }), { status })),
  )
}

describe('SettingsGeneral opening sessions and files', () => {
  beforeEach(() => {
    localStorage.clear()
    answerPlaces()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('marks changed interface values and the editor on return, clearing each restored default', async () => {
    const wrapper = mountGeneral()
    const defaults = (page: typeof wrapper) =>
      page.findAll('.settings-row-default').map((note) => note.text())
    expect(defaults(wrapper)).toEqual([])
    select(wrapper, 'Editor for files').vm.$emit('update:modelValue', 'cursor')
    select(wrapper, 'State names').vm.$emit('update:modelValue', 'workflow')
    await wrapper.get('[aria-label="Execution tab on a card"]').trigger('click')
    await wrapper.get('[aria-label="Subagent tool activity"]').trigger('click')
    await flushPromises()
    wrapper.unmount()
    const reopened = mountGeneral()
    expect(defaults(reopened)).toEqual([
      'Default: Translated',
      'Default: Off',
      'Default: On',
      'Default: VS Code',
    ])
    select(reopened, 'Editor for files').vm.$emit('update:modelValue', 'vscode')
    await reopened.get('[aria-label="Execution tab on a card"]').trigger('click')
    expect(defaults(reopened)).toEqual(['Default: Translated', 'Default: On'])
  })

  it('offers each family only the places that can hold its sessions', () => {
    const wrapper = mountGeneral()
    // The fallback is explained beside its own control.
    const heads = groupHeads(wrapper)
    expect(heads.length).toBeGreaterThan(0)
    for (const head of heads) expect(head.said).toBe(head.heading)
    expect(wrapper.findAll('.settings-opening-fallback').map((hint) => hint.text())).toEqual(
      Array.from(
        { length: 2 },
        () => 'Used when the last client is unknown or cannot open the session.',
      ),
    )
    expect(values(wrapper, `Claude Code: ${FALLBACK}`)).toEqual([
      'vscode',
      'vscode-insiders',
      'cursor',
      'windsurf',
      'terminal',
      'claude-desktop',
    ])
    expect(values(wrapper, `Codex: ${FALLBACK}`)).toContain('codex-app')
    expect(values(wrapper, `Codex: ${FALLBACK}`)).not.toContain('claude-desktop')
    expect(values(wrapper, `Other clients: ${OPENING_RULE}`)).toEqual(['', 'custom'])
    expect(select(wrapper, 'Editor for files').props('modelValue')).toBe('vscode')
  })

  // Settings kept a copy of the table once, so a better glyph for a client reached a
  // session's open action and not its choice here, or the other way round.
  it('draws each place by the one table every other surface reads', () => {
    const wrapper = mountGeneral()
    const options = [`Claude Code: ${FALLBACK}`, `Codex: ${FALLBACK}`, 'Editor for files'].flatMap(
      (label) => select(wrapper, label).props('options') as ChoiceOption[],
    )
    expect(options.length).toBeGreaterThan(10)
    for (const { value, icon } of options) {
      expect(icon, value).toBeDefined()
      expect(icon, value).toBe(placeIcon(value))
    }
    const always = select(wrapper, `Other clients: ${OPENING_RULE}`).props(
      'options',
    ) as ChoiceOption[]
    expect(always.find(({ value }) => value === 'custom')?.icon).toBe(placeIcon('custom'))
  })

  it('does not offer what is not installed, and says what a chosen one comes to', async () => {
    answerPlaces(['cursor'])
    localStorage.setItem(
      'valkama-settings',
      JSON.stringify({ sessions: { codex: { fallback: 'cursor', always: '', command: '' } } }),
    )
    const wrapper = mountGeneral()
    await flushPromises()
    expect(values(wrapper, `Claude Code: ${FALLBACK}`)).not.toContain('cursor')
    expect(values(wrapper, 'Editor for files')).toEqual(['vscode', 'vscode-insiders', 'windsurf'])
    expect(values(wrapper, `Codex: ${FALLBACK}`)).toContain('cursor')
    expect(wrapper.get('.settings-opening-note').text()).toBe(
      'Cursor is not installed here, so its sessions and files go to VS Code.',
    )
  })

  it('enables recent subagent tools by default and remembers when they are hidden', async () => {
    const wrapper = mountGeneral()
    const toggle = wrapper.get('[role="switch"][aria-label="Subagent tool activity"]')
    expect(toggle.attributes('aria-checked')).toBe('true')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-checked')).toBe('false')
    await wrapper.vm.$nextTick()
    expect(JSON.parse(localStorage.getItem('valkama-settings') ?? '{}').agentProgress).toBe(false)
  })

  it('keeps the Execution tab off until the switch turns it on, and saves that at once', async () => {
    const wrapper = mountGeneral()
    const toggle = wrapper.get('[role="switch"]')
    expect(toggle.attributes('aria-label')).toMatch(/^Execution tab on a card/u)
    expect(toggle.attributes('aria-checked')).toBe('false')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-checked')).toBe('true')
    await wrapper.vm.$nextTick()
    expect(JSON.parse(localStorage.getItem('valkama-settings') ?? '{}').executionTab).toBe(true)
  })

  it('offers every place and says so when what is installed cannot be read', async () => {
    answerPlaces([], 503)
    const wrapper = mountGeneral()
    await flushPromises()
    expect(values(wrapper, 'Editor for files')).toContain('cursor')
    expect(wrapper.get('.settings-opening-unknown').text()).toContain('could not be checked')
  })

  it('says beside the family when a place replaces the rule, and keeps it', async () => {
    const wrapper = mountGeneral()
    select(wrapper, `Codex: ${OPENING_RULE}`).vm.$emit('update:modelValue', 'terminal')
    await wrapper.vm.$nextTick()
    expect(wrapper.get('.settings-opening-note').text()).toContain(
      'Valkama tries to open Codex sessions in a terminal, regardless of the previous client.',
    )
    const stored = JSON.parse(localStorage.getItem('valkama-settings') ?? '{}')
    expect(stored.sessions.codex.always).toBe('terminal')
    expect(
      wrapper.findAllComponents(SelectionControl).map((control) => control.props('label')),
    ).not.toContain(`Codex: ${FALLBACK}`)
    select(wrapper, `Codex: ${OPENING_RULE}`).vm.$emit('update:modelValue', '')
    await wrapper.vm.$nextTick()
    expect(select(wrapper, `Codex: ${FALLBACK}`).props('modelValue')).toBe('vscode')
  })

  it('asks for a custom command only once its field is left empty, and says what holds', async () => {
    const wrapper = mountGeneral()
    select(wrapper, `Claude Code: ${OPENING_RULE}`).vm.$emit('update:modelValue', 'custom')
    await wrapper.vm.$nextTick()
    const field = wrapper.getComponent(VTextInput)
    // Saved as chosen: no error before the owner could type, and the row says what a press does.
    expect(field.props('error')).toBe('')
    expect(wrapper.get('.settings-opening-note').text()).toBe(
      'Until there is a command, these sessions do not open.',
    )
    const stored = JSON.parse(localStorage.getItem('valkama-settings') ?? '{}')
    expect(stored.sessions.claude).toMatchObject({ always: 'custom', command: '' })

    await field.get('input').trigger('focusout')
    expect(field.props('error')).toBe('Enter a command to open sessions with.')
    field.vm.$emit('update:modelValue', 'code {cwd}')
    await wrapper.vm.$nextTick()
    expect(field.props('error')).toBe('')
    expect(wrapper.find('.settings-opening-note').exists()).toBe(false)
  })

  it('shows what an older build stored, translated', () => {
    localStorage.setItem(
      'valkama-settings',
      JSON.stringify({ openers: { claude: { kind: 'cursor', command: '' } } }),
    )
    const wrapper = mountGeneral()
    expect(select(wrapper, `Claude Code: ${FALLBACK}`).props('modelValue')).toBe('cursor')
  })
})
