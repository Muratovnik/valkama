/**
 * The executor's sign on the button that opens its session. A tile draws who works an item by
 * its client — Claude's sign, Codex's, any other client's — and the card drew the same
 * executor by the place its session opens in, VS Code's or a terminal's, so one person read
 * two signs for one executor. The button now draws the client's sign as the tile does, and the
 * place stays in what a press does: the hint, «Open in VS Code», and the button's name.
 */
import { createPinia } from 'pinia'
import { defineComponent, h, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import ExecutorLink from '@/features/session-open/ExecutorLink.vue'

import { holderGlyph } from '@/entities/work-item/utils/facetExecutor.ts'

import { createAppI18n, messages } from '@/shared/i18n/index.ts'
import { sessionLabels } from '@/shared/lib/actor.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

import { hintOf } from '../support/hint.ts'
import {
  answerPlans,
  desktop,
  desktopStep,
  executor,
  mountAction,
  NAME,
  plan,
  resetOutsideWorld,
  restoreOutsideWorld,
  SESSION,
  terminal,
  vscode,
  windowSteps,
} from '../support/openActionHarness.ts'

beforeEach(resetOutsideWorld)
afterEach(restoreOutsideWorld)

const localCard = () => true

describe('the link from a holder to the session its client knows', () => {
  it('a holder with no session stays the text it was', () => {
    const reads = answerPlans({})
    const i18n = createAppI18n('en')
    const none = {
      session: null,
      agent: null,
      opened_in: '',
      opened_host: '',
      family: '',
      state: 'none',
    } as const
    const wrapper = mount(ExecutorLink, {
      props: { holder: 'the owner', executor: none },
      global: { plugins: [createPinia(), i18n] },
    })
    expect(wrapper.text()).toBe('the owner')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(reads).not.toHaveBeenCalled()
  })

  it('a holder with a session names it, shortened, with the whole of it in its description', async () => {
    answerPlans(plan(desktop, { ...desktop, source: 'recorded' }, [desktopStep]))
    const i18n = createAppI18n('en')
    const holder = `claude (session ${SESSION})`
    const sessions = ref([SESSION])
    const wrapper = mount(
      defineComponent({
        setup() {
          provideTranscriptScope(localCard, (id) => sessionLabels(sessions.value)(id))
        },
        render() {
          return h(ExecutorLink, { holder, executor: executor(desktop), detail: 'Responsible' })
        },
      }),
      { global: { plugins: [createPinia(), i18n] } },
    )
    await flushPromises()
    const button = wrapper.get('button.open-action')
    expect(button.get('.open-action-name').text()).toBe('claude · 6f1c2a8e-0000')
    expect(button.attributes('aria-description')).toContain(holder)
    expect(button.attributes('aria-description')).toContain('Responsible')
    // The hover says what a press does; the holder's name is on the button.
    expect(hintOf(button)).toBe('Open in Claude Desktop')
    sessions.value.push(`${SESSION.slice(0, -1)}2`)
    await nextTick()
    expect(button.get('.open-action-name').text()).toBe('claude · 6f1c2a8e…0001')
    expect(wrapper.get('.session-copy').attributes('aria-description')).toBe(SESSION)
    wrapper.unmount()
  })
})

/** The drawing of the glyph a tile gives an executor of this client. */
function tileDrawing(client: 'claude' | 'codex' | 'other') {
  const glyph = holderGlyph('someone', { client, session: null, stale: false })
  if (!glyph) throw new Error('no glyph')
  const icon = mount(VIcon, {
    props: { name: glyph, size: 14 },
    global: { plugins: [createI18n({ legacy: false, locale: 'en', messages })] },
  })
  const drawing = icon.get('svg').element.innerHTML
  icon.unmount()
  return drawing
}

describe("the executor's sign is its client's, as a tile draws it", () => {
  it.each([
    { family: 'claude', word: 'Claude Code' },
    { family: 'codex', word: 'Codex' },
    { family: 'other', word: 'Another client' },
  ] as const)('a $family session opening in VS Code', async ({ family, word }) => {
    answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const wrapper = mountAction({ executor: { ...executor(vscode), family } })
    await flushPromises()
    const button = wrapper.get('button.open-action')
    const marks = button.findAll('.open-action-mark')
    expect(marks.map((mark) => mark.attributes('data-mark'))).toEqual(['client'])
    const [sign] = marks
    expect(sign?.attributes('aria-label')).toBe(word)
    expect(hintOf(sign)).toBe(word)
    // The tile's own drawing, not VS Code's mark.
    expect(sign?.get('svg').element.innerHTML).toBe(tileDrawing(family))
    // The place is what a press does: in the hint and in the button's name.
    expect(hintOf(button)).toBe('Open in VS Code')
    expect(button.attributes('aria-label')).toBe(`Open session ${NAME} in VS Code`)
    wrapper.unmount()
  })

  it('a session open in a terminal names the place in its hint and leaves activity unknown', async () => {
    answerPlans(
      plan(
        terminal,
        { ...vscode, source: 'fallback' },
        [{ kind: 'explain', reason: 'live-in-terminal' }, ...windowSteps],
        'live',
      ),
    )
    const wrapper = mountAction({ executor: executor(terminal, 'live') }, 'ru')
    await flushPromises()
    const button = wrapper.get('button.open-action')
    const marks = button.findAll('.open-action-mark').map((mark) => mark.attributes('aria-label'))
    expect(marks).toEqual(['Claude Code', 'Сессия открыта · текущая активность неизвестна'])
    expect(button.find('[data-mark="place"]').exists()).toBe(false)
    expect(button.attributes('aria-label')).toContain('в терминале')
    expect(tooltipOf(button.element)?.note).toBe('Claude Code · открыта в терминале')
    wrapper.unmount()
  })

  it('reads from the executor name and ID and keeps the launch destination separate', async () => {
    answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps, 'live'))
    const actor = 'claude agent reviewer'
    const short = '6f1c2a8e-0000'
    const name = `${actor} · ${short}`
    const wrapper = mountAction({ actor, name, executor: executor(vscode, 'live') }, 'en', true)
    await flushPromises()
    const button = wrapper.get('button.open-action')
    const identity = `${actor}, ${short}`
    expect(button.attributes('aria-label')).toContain(identity)
    expect(tooltipOf(button.element)).toMatchObject({
      text: 'Open in VS Code',
      note: 'Claude Code · open',
      words: '',
    })
    const transcript = wrapper.get(`button[aria-label="Read transcript for ${identity}"]`)
    expect(transcript.get('.open-action-name').text()).toBe(actor)
    expect(transcript.get('.holder-id').text()).toBe(short)
    expect(tooltipOf(transcript.element)?.text).toBe('Read transcript')
    expect(tooltipOf(transcript.element)?.note).toBe(SESSION)
    wrapper.unmount()
  })
})
