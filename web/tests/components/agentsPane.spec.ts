import { createPinia } from 'pinia'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

import { page, serveTranscript } from '../support/transcriptConversation.ts'

const main = { client: 'claude', session_id: 'main' }
const reviewer = { ...main, agent_id: 'reviewer' }
const tester = { ...main, agent_id: 'tester' }
const helper = { client: 'claude', session_id: 'reviewer', agent_id: 'helper', via: 'main' }
const started = (target: object, label: string, ended_at: string | null = null) => ({
  target,
  label,
  last_activity_at: '2026-02-01T10:00:00Z',
  ended_at,
})
const launch = (name: string, child: object) => ({ id: name, kind: 'subagent', name, child })

/** A conversation of two agents, one at work; the first launched one of its own. */
const PAGES: Record<string, object> = {
  main: {
    ...page([launch('Review the menu', reviewer)], null, 'end', true),
    children: [
      started(tester, 'Test the menu', '2026-02-01T10:05:00Z'),
      started(reviewer, 'Review the menu'),
    ],
  },
  reviewer: page([launch('Check one word', helper)], null, 'end', false),
  tester: page([{ id: 'tested', kind: 'assistant', text: 'All seven pass' }], null, 'end', false),
  helper: page([{ id: 'word', kind: 'assistant', text: 'The word is right' }], null, 'end', false),
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-02-01T10:30:00Z') })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

async function reader(pages = PAGES) {
  serveTranscript(async (url) => {
    const params = new URL(url, 'http://localhost').searchParams
    return params.has('progress')
      ? Response.json({ state: 'ready', tools: [] })
      : Response.json(pages[params.get('agent_id') ?? 'main'])
  })
  const wrapper = mount(TranscriptPanel, {
    props: { target: main },
    attachTo: document.body,
    global: { plugins: [createPinia(), createAppI18n('en')], stubs: { OpenAction: true } },
  })
  await flushPromises()
  const pane = () => wrapper.get('[data-agents-pane]')
  const press = async (selector: string) => {
    const button = wrapper.get<HTMLElement>(selector)
    button.element.focus()
    await button.trigger('click')
    await flushPromises()
    return button.element
  }
  const row = (name: string) =>
    pane()
      .findAll('[data-agents-list] button')
      .find((button) => button.text().includes(name))
  const open = async (name: string) => {
    const button = row(name)
    await button?.trigger('click')
    await flushPromises()
    return button?.element
  }
  const shown = () => pane().get('[data-agent-shown="true"]')
  return { wrapper, pane, press, open, shown }
}

const AGENTS = '[data-conversation-agents]'

it('has no button of agents where the conversation launched none', async () => {
  const { wrapper } = await reader({
    main: page([{ id: 'one', kind: 'user', text: 'Question' }], null, 'end', false),
  })
  expect(wrapper.text()).toContain('Question')
  expect(wrapper.find(AGENTS).exists()).toBe(false)
  wrapper.unmount()
})

it('opens the list from the head, puts the reader on it and gives the focus back', async () => {
  const { wrapper, pane, press } = await reader()
  try {
    const button = wrapper.get(AGENTS)
    expect(button.attributes('aria-label')).toBe('Agents: 2, running: 1')
    expect(button.text()).toBe('1 of 2')
    expect(button.attributes('aria-expanded')).toBe('false')
    const element = await press(AGENTS)
    expect(button.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement).toBe(pane().get('[data-agents-list]').element)
    expect(
      pane()
        .findAll('section h4, section .agent-name')
        .map((part) => part.text()),
    ).toEqual(['Running · 1', 'Review the menu', 'Finished · 1', 'Test the menu'])
    await press('[aria-label="Close agents"]')
    expect(wrapper.find('[data-agents-pane]').exists()).toBe(false)
    expect(document.activeElement).toBe(element)
  } finally {
    wrapper.unmount()
  }
})

it('opens an agent in the pane and goes back a step onto the row it was opened from', async () => {
  const { wrapper, pane, press, open, shown } = await reader()
  try {
    await press(AGENTS)
    const row = await open('Review the menu')
    expect(pane().get('h3').text()).toBe('Review the menu')
    expect(document.activeElement).toBe(shown().get('[role="region"]').element)

    // The agent launched one of its own: its conversation opens over the first.
    const deeper = shown().get<HTMLElement>('[data-transcript-entry="Check one word"] button')
    await deeper.trigger('click')
    await flushPromises()
    expect(shown().text()).toContain('The word is right')
    expect(pane().get('h3').text()).toBe('Check one word')

    await press('[aria-label="Back to the agent that launched it"]')
    expect(pane().get('h3').text()).toBe('Review the menu')
    expect(document.activeElement).toBe(deeper.element)

    await press('[aria-label="All agents"]')
    expect(pane().get('h3').text()).toBe('Agents')
    expect(document.activeElement).toBe(row)

    await open('Test the menu')
    expect(shown().text()).toContain('All seven pass')
  } finally {
    wrapper.unmount()
  }
})

/** Presses Escape where the reader stands and says whether it was taken. */
async function escape() {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  document.activeElement?.dispatchEvent(event)
  await flushPromises()
  return event.defaultPrevented
}

it('takes Escape a step back and closes on it from the list, never leaving it to the workspace', async () => {
  const { wrapper, pane, press, open } = await reader()
  const left = vi.fn()
  window.addEventListener('keydown', left)
  try {
    const button = await press(AGENTS)
    const row = await open('Review the menu')
    expect(await escape()).toBe(true)
    expect(pane().get('h3').text()).toBe('Agents')
    expect(document.activeElement).toBe(row)
    expect(await escape()).toBe(true)
    expect(wrapper.find('[data-agents-pane]').exists()).toBe(false)
    expect(document.activeElement).toBe(button)
    // Outside the pane the key stays the workspace's, which closes the conversation.
    expect(await escape()).toBe(false)
    expect(left).toHaveBeenCalledTimes(3)
  } finally {
    window.removeEventListener('keydown', left)
    wrapper.unmount()
  }
})

it('opens an agent from its line in the journal and closes onto that line', async () => {
  const { wrapper, press, shown } = await reader()
  try {
    const line = await press('[data-transcript-entry="Review the menu"] button')
    expect(shown().text()).toContain('Check one word')
    await press('[aria-label="Close agents"]')
    expect(wrapper.find('[data-agents-pane]').exists()).toBe(false)
    expect(document.activeElement).toBe(line)
  } finally {
    wrapper.unmount()
  }
})
