import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import ReplyRail from '@/features/session-open/ReplyRail.vue'

import { createAppI18n } from '@/shared/i18n/index.ts'

import {
  message,
  mountConversation,
  page,
  serveTranscript,
} from '../support/transcriptConversation.ts'

const reply = (id: string, text: string, answer = `Answer to ${text}`) => ({
  id,
  text,
  answer,
  from: `at-${id}`,
})
const question = (id: string, text: string) => ({ id, kind: 'user', text })

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

function rail(lit: boolean[]) {
  const marks = lit.map((on, index) => ({
    ...reply(String(index + 1), `Question ${index + 1}`),
    lit: on,
  }))
  const wrapper = mount(ReplyRail, {
    props: { marks },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')] },
  })
  const buttons = () => wrapper.findAll('button')
  const stops = () => buttons().map((mark) => mark.attributes('tabindex'))
  const focused = () => buttons().findIndex(({ element }) => element === document.activeElement)
  return { wrapper, marks, buttons, stops, focused }
}

it('names each mark by its message and tells which turns are on screen', () => {
  const { wrapper, buttons, stops } = rail([false, true, true])
  expect(wrapper.get('nav').attributes('aria-label')).toBe('Your messages')
  expect(buttons().map((mark) => mark.attributes('aria-label'))).toEqual([
    'Question 1',
    'Question 2',
    'Question 3',
  ])
  expect(buttons().map((mark) => mark.attributes('aria-current'))).toEqual([
    undefined,
    'true',
    'true',
  ])
  expect(stops()).toEqual(['-1', '-1', '0'])
  wrapper.unmount()
})

it('shows how a message and its answer begin, by the pointer and by the arrows', async () => {
  const { wrapper, marks, buttons, focused } = rail([true, false, false])
  const press = async (key: string) => {
    await buttons()[focused()].trigger('keydown', { key })
  }
  expect(wrapper.find('.reply-card').exists()).toBe(false)
  await buttons()[1].trigger('pointerenter')
  expect(wrapper.get('.reply-card').text()).toContain('Question 2')
  expect(wrapper.get('.reply-card').text()).toContain('Answer to Question 2')
  await wrapper.get('nav').trigger('pointerleave')
  expect(wrapper.find('.reply-card').exists()).toBe(false)

  const first = buttons()[0].element
  first.focus()
  await press('ArrowDown')
  expect(focused()).toBe(1)
  expect(wrapper.get('.reply-card').text()).toContain('Question 2')
  await press('End')
  expect(focused()).toBe(2)
  await press('ArrowDown')
  expect(focused()).toBe(2)
  await press('Home')
  expect(focused()).toBe(0)
  await press('Escape')
  expect(wrapper.find('.reply-card').exists()).toBe(false)
  expect(document.activeElement).toBe(first)
  await buttons()[2].trigger('click')
  expect(wrapper.emitted('visit')).toEqual([[marks[2]]])
  wrapper.unmount()
})

function sized(region: Element) {
  Object.defineProperties(region, {
    clientHeight: { value: 400 },
    scrollHeight: { value: 4000 },
  })
}

it('goes to a reply that is loaded and opens the conversation at one that is not', async () => {
  const load = serveTranscript(
    vi.fn(async (url: string) => {
      const after = new URL(url, 'http://localhost').searchParams.get('after')
      return Response.json(
        after === 'at-10.0'
          ? { ...page([question('10.0', 'First')], null, 'mid', false), has_newer: true }
          : page([question('90.0', 'Second'), message('91.0')], 'older', 'end', false),
      )
    }),
    [reply('10.0', '**First**', 'Agreed on `dates`'), reply('90.0', 'Second')],
  )
  const wrapper = mountConversation({ attachTo: document.body })
  const mark = (name: string) => wrapper.get(`nav [aria-label="${name}"]`)
  const focused = () => (document.activeElement as HTMLElement).dataset.transcriptEntry
  try {
    await flushPromises()
    sized(wrapper.get('[role="region"]').element)
    const reads = load.mock.calls.length
    await mark('Second').trigger('click')
    await flushPromises()
    expect(focused()).toBe('90.0')
    expect(load).toHaveBeenCalledTimes(reads)

    // The words of a mark are the message as it reads, with none of its Markdown.
    await mark('First').trigger('pointerenter')
    expect(wrapper.get('.reply-card').text()).toContain('Agreed on dates')
    expect(wrapper.find('[data-transcript-entry="10.0"]').exists()).toBe(false)
    await mark('First').trigger('click')
    await flushPromises()
    expect(focused()).toBe('10.0')
    expect(wrapper.find('[data-transcript-entry="90.0"]').exists()).toBe(false)
  } finally {
    wrapper.unmount()
  }
})

it.each([
  ['two messages', [reply('1.0', 'One'), reply('2.0', 'Two')], 2],
  ['one message', [reply('1.0', 'One')], 0],
  ['no message', [], 0],
])('has a mark for each of %s, from the second on', async (_, replies, count) => {
  serveTranscript(
    async () => Response.json(page([question('1.0', 'One')], null, 'end', false)),
    replies,
  )
  const wrapper = mountConversation()
  await flushPromises()
  expect(wrapper.get('[data-transcript-entry="1.0"]').text()).toContain('One')
  expect(wrapper.findAll('nav button')).toHaveLength(count)
  wrapper.unmount()
})

it('reads a conversation as before when its marks cannot be read', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('replies=1')
      ? new Response('{}', { status: 503 })
      : Response.json(page([question('1.0', 'One')], null, 'end', false)),
  )
  const wrapper = mountConversation()
  await flushPromises()
  expect(wrapper.get('[data-transcript-entry="1.0"]').text()).toContain('One')
  expect(wrapper.find('nav').exists()).toBe(false)
  expect(wrapper.find('.transcript-status').exists()).toBe(false)
  wrapper.unmount()
})
