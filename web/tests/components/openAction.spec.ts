/**
 * The button that opens a session in its own client, through the real planner client and the
 * real dictionary: what it says before any press, row by row of the table the feature
 * promises. The server's plan and the window are the only doubles.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { DEFAULT_SETTINGS } from '@/shared/lib/settings.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { hintOf } from '../support/hint.ts'
import {
  answerPlans,
  desktop,
  DESKTOP_LINK,
  desktopStep,
  mountAction,
  NAME,
  nowhere,
  opened,
  plan,
  resetOutsideWorld,
  restoreOutsideWorld,
  say,
  SESSION,
  terminal,
  vscode,
  windowSteps,
} from '../support/openActionHarness.ts'

const terminalPlan = () =>
  plan(
    terminal,
    { ...vscode, source: 'fallback' },
    [{ kind: 'explain', reason: 'live-in-terminal' }, ...windowSteps],
    'live',
  )

/**
 * What the button shows, the name a glyph alone has in place of words, what a rest of the
 * pointer adds and what a screen reader hears after the name.
 */
function read(wrapper: ReturnType<typeof mountAction>) {
  const button = wrapper.get('button.open-action')
  const tooltip = tooltipOf(button.element)
  return {
    description: button.attributes('aria-description') ?? '',
    name: button.attributes('aria-label'),
    hover: [tooltip?.text, tooltip?.note].filter(Boolean).join('\n'),
    shown: button.text(),
  }
}

/** The words that stand where nothing opens, and the why their sign says. */
function readStill(wrapper: ReturnType<typeof mountAction>) {
  expect(wrapper.find('button.open-action').exists()).toBe(false)
  return {
    shown: wrapper.get('.open-action-still').text(),
    why: wrapper.get('.open-action-still .info-tip-trigger').attributes('aria-label'),
  }
}

function always(choice: string, command = '') {
  localStorage.setItem(
    'valkama-settings',
    JSON.stringify({
      ...DEFAULT_SETTINGS,
      sessions: {
        ...DEFAULT_SETTINGS.sessions,
        claude: { ...DEFAULT_SETTINGS.sessions.claude, always: choice, command },
      },
    }),
  )
}

const whyPanel = () => document.querySelector('[role="tooltip"].info-tip-panel')

beforeEach(resetOutsideWorld)
afterEach(restoreOutsideWorld)

describe('what stands before any press', () => {
  it('a known place that opens is named, and one press opens it', async () => {
    answerPlans(plan(desktop, { ...desktop, source: 'recorded' }, [desktopStep]))
    const wrapper = mountAction()
    await flushPromises()
    // The words say it all: nothing is added on hover, and nothing renames them.
    expect(read(wrapper)).toEqual({
      description: '',
      hover: '',
      name: undefined,
      shown: 'Open in Claude Desktop',
    })

    await wrapper.get('button.open-action').trigger('click')
    await flushPromises()
    expect(opened.mock.calls.map(([link]) => link)).toEqual([DESKTOP_LINK])
    expect(say).toHaveBeenCalledWith(`Session ${NAME} opened in Claude Desktop`, 'done')
    expect(document.querySelector('[role="dialog"]')).toBeNull()
    wrapper.unmount()
  })

  it('the place reads in Russian as a phrase of the sentence', async () => {
    answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const wrapper = mountAction({}, 'ru')
    await flushPromises()
    expect(read(wrapper).shown).toBe('Открыть в VS Code')
    wrapper.unmount()
  })

  it('an unknown place names where it falls back to, and says it does not know', async () => {
    answerPlans(
      plan({ ...nowhere, source: 'none' }, { ...vscode, source: 'fallback' }, windowSteps),
    )
    const wrapper = mountAction()
    await flushPromises()
    const why = 'Where it is open is unknown; it opens in VS Code'
    expect(read(wrapper)).toMatchObject({ description: why, shown: 'Open in VS Code' })
    wrapper.unmount()
  })

  it('a place only a row’s first open gives is the plan’s, and says so', async () => {
    const codex = { opened_in: 'app', opened_host: 'codex-app' }
    answerPlans(
      plan({ ...codex, source: 'derived', first_open: true }, { ...codex, source: 'derived' }, [
        { kind: 'open-link', scheme: 'codex', link: `codex://threads/${SESSION}` },
      ]),
    )
    const wrapper = mountAction()
    await flushPromises()
    const why = 'by where it was first opened'
    expect(read(wrapper)).toMatchObject({ description: why, shown: 'Open in Codex' })
    wrapper.unmount()
  })

  it('a session running in a terminal says so, and a press shows why and what can be done', async () => {
    answerPlans(terminalPlan())
    const wrapper = mountAction()
    await flushPromises()
    expect(read(wrapper)).toMatchObject({
      description: expect.stringMatching(/^open\nIt runs in a terminal;/u),
      shown: 'Show what can be done',
    })

    const pressed = wrapper.get('button.open-action').element as HTMLElement
    pressed.focus()
    pressed.click()
    await flushPromises()
    const panel = document.querySelector('[role="dialog"]')
    expect(panel?.textContent).toContain('a second copy would write to the same session')
    expect(panel?.textContent).toContain('See it in VS Code')
    // Nothing runs on the press that only explains, and focus waits on the first action.
    expect(opened).not.toHaveBeenCalled()
    expect(document.activeElement?.textContent?.trim()).toBe('Open the project window in VS Code')

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await flushPromises()
    await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull())
    await vi.waitFor(() => expect(document.activeElement).toBe(pressed))
    wrapper.unmount()
  })

  it.each([
    ['en', 'Show what can be done'],
    ['ru', 'Показать, что можно сделать'],
  ] as const)('a glyph alone is named by what it does, in %s', async (locale, title) => {
    answerPlans(terminalPlan())
    const reader = mountAction({ icon: true }, locale)
    await flushPromises()
    expect(read(reader)).toMatchObject({ name: title, shown: '' })
    expect(hintOf(reader.get('button.open-action'))).toBe(title)
    expect(reader.find('button.open-action svg').exists()).toBe(true)
    reader.unmount()
  })

  it.each([
    [
      'an unknown place',
      () => plan({ ...nowhere, source: 'none' }, { ...vscode, source: 'fallback' }, windowSteps),
      'Where it is open is unknown; it opens in VS Code',
    ],
    [
      'a session that runs',
      terminalPlan,
      'It runs in a terminal; a second copy would write to the same session.',
    ],
    [
      'the owner’s setting',
      () => plan(desktop, { ...vscode, source: 'always' }, windowSteps),
      'opens in VS Code — by your setting',
    ],
  ])('a rest of the pointer says why it opens there: %s', async (_case, answered, why) => {
    answerPlans(answered())
    const wrapper = mountAction()
    await flushPromises()
    expect(read(wrapper).hover).toBe(why)
    wrapper.unmount()
  })

  it('names what it opens where that is not the session beside it', async () => {
    const action = 'Open the parent session'
    answerPlans(new Promise(() => {}))
    const waiting = mountAction({ action })
    expect(read(waiting).shown).toBe(action)
    waiting.unmount()
    answerPlans(plan(desktop, { ...desktop, source: 'recorded' }, [desktopStep]))
    const wrapper = mountAction({ action })
    await flushPromises()
    expect(read(wrapper).shown).toBe('Open the parent session in Claude Desktop')
    wrapper.unmount()
  })

  it('names a single browser copy step in the reader', async () => {
    answerPlans(
      plan(terminal, { ...terminal, source: 'recorded' }, [{ kind: 'copy', text: 'resume' }]),
    )
    const wrapper = mountAction({ icon: true })
    await flushPromises()
    const button = wrapper.get('button.open-action')
    expect(button.attributes('aria-label')).toBe('Copy the command')
    expect(button.text()).toBe('')
    expect(button.find('svg').exists()).toBe(true)
    expect(hintOf(button)).toBe('Copy the command')
    wrapper.unmount()
  })

  it('a session running without a window is no button and says where it is stopped', async () => {
    const headless = { opened_in: 'headless', opened_host: '' }
    answerPlans(plan(headless, null, [{ kind: 'explain', reason: 'live-headless' }], 'headless'))
    const wrapper = mountAction()
    await flushPromises()
    expect(readStill(wrapper)).toEqual({
      shown: 'No window · open',
      why: 'It runs without a window; it is stopped from its attempt.',
    })
    // The why is the control beside the words, never a hint of the words themselves.
    expect(wrapper.findAll('.open-action-still [data-tooltip]')).toHaveLength(0)
    wrapper.unmount()
  })

  it('a session the client lost is no button, in the quiet ink, and says a copy is kept', async () => {
    answerPlans(plan(nowhere, null, [{ kind: 'explain', reason: 'gone', archived: true }], 'gone'))
    const wrapper = mountAction()
    await flushPromises()
    const { shown, why } = readStill(wrapper)
    expect(shown).toBe('not in client')
    expect(why).toContain('The client no longer has this session.')
    expect(why).toContain('Valkama keeps an archive copy. The viewer can only read the original.')
    wrapper.unmount()
  })

  it('a reason is reachable with no pointer: the keyboard opens it and Escape closes it', async () => {
    answerPlans(plan(nowhere, null, [{ kind: 'explain', reason: 'gone' }], 'gone'))
    const wrapper = mountAction()
    await flushPromises()
    const why = wrapper.get('.open-action-still .info-tip-trigger')
    await why.trigger('click')
    expect(whyPanel()?.textContent?.trim()).toBe('The client no longer has this session.')
    await why.trigger('keydown', { key: 'Escape' })
    expect(whyPanel()).toBeNull()
    wrapper.unmount()
  })

  it('a folder or a program that is missing is said in place of the place, and is no button', async () => {
    for (const [step, words] of [
      [{ kind: 'explain', reason: 'no-folder' }, 'session folder unknown'],
      [{ kind: 'explain', reason: 'not-installed', host: 'vscode' }, 'VS Code is not installed'],
    ] as const) {
      answerPlans(plan(vscode, null, [step]))
      const wrapper = mountAction()
      await flushPromises()
      expect(readStill(wrapper).shown).toBe(words)
      wrapper.unmount()
    }
  })
})

describe('"always open in" is named while it is on', () => {
  it('from the plan: the place in words and "by your setting" in the hint', async () => {
    always('vscode')
    const reads = answerPlans(plan(desktop, { ...vscode, source: 'always' }, windowSteps))
    const wrapper = mountAction()
    await flushPromises()
    const why = 'opens in VS Code — by your setting'
    expect(read(wrapper)).toMatchObject({ description: why, shown: 'Open in VS Code' })
    expect(String(reads.mock.calls[0])).toContain('always=vscode')
    wrapper.unmount()
  })

  it('before the plan has answered too, in Russian as the owner’s decision says it', () => {
    always('vscode')
    answerPlans(new Promise(() => {}))
    const wrapper = mountAction({}, 'ru')
    const why = 'откроется в VS Code — по настройке'
    expect(read(wrapper)).toMatchObject({ description: why, shown: 'Открыть в VS Code' })
    wrapper.unmount()
  })

  it('the owner’s own command takes no plan and says it is the setting', async () => {
    Object.assign(window, { valkamaDesktop: { openSession: vi.fn() } })
    always('custom', 'tool {session}')
    const reads = answerPlans({})
    const wrapper = mountAction()
    await flushPromises()
    const why = 'runs your own command — by your setting'
    expect(read(wrapper)).toMatchObject({ description: why, shown: 'Your own command' })
    expect(reads).not.toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('reading the plan before a press', () => {
  it('asks once for the buttons of one session, and opens nothing by asking', async () => {
    const reads = answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const first = mountAction()
    const second = mountAction({ icon: true })
    await flushPromises()
    expect(reads).toHaveBeenCalledTimes(1)
    expect(opened).not.toHaveBeenCalled()
    first.unmount()
    second.unmount()
  })

  it('asks the app’s plan in the app, and the app is not asked to do anything', async () => {
    const openSession = vi.fn()
    Object.assign(window, { valkamaDesktop: { openSession } })
    const reads = answerPlans(plan(vscode, { ...vscode, source: 'recorded' }, windowSteps))
    const wrapper = mountAction()
    await flushPromises()
    expect(String(reads.mock.calls[0])).toContain('surface=desktop')
    expect(openSession).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('stays a button that names no place when the read fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('C:\\work\\secret refused')
      }),
    )
    const wrapper = mountAction()
    await flushPromises()
    expect(read(wrapper).shown).toBe('Open session')
    expect(wrapper.html()).not.toContain('secret')
    wrapper.unmount()
  })
})
