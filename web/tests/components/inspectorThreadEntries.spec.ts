import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { replyInThread } from '@/shared/api/planningApi.ts'
import { messages } from '@/shared/i18n/index.ts'

import { getButton } from '../fixtures/workItem.ts'
import { requestEntry } from '../support/inputRequests.ts'
import {
  card,
  heldReread,
  open,
  reply,
  replyField,
  root,
  time,
  unmountAll,
  written,
} from '../support/threadCard.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  replyInThread: vi.fn(),
}))

beforeEach(() => {
  sessionStorage.clear()
  vi.mocked(replyInThread).mockReset()
})
afterEach(unmountAll)

function asked() {
  const entry = requestEntry()
  entry.request = { ...entry.request, status: 'pending', created_at: time(1) }
  return entry
}
const count = (wrapper: VueWrapper) => wrapper.get('.section-header-count').text()

describe('a question has a thread too', () => {
  it('replies under the question, shows the replies there, and offers no mark', async () => {
    const entry = asked()
    const id = entry.request.request_id
    const under = root(2, { reply_to_request: id, body: 'Which docs?' })
    const item = card([under])
    const { read, release } = heldReread()
    const wrapper = open(item, { questions: [entry], reread: read })
    const tail = wrapper.get('.thread-question .thread-tail')
    expect(tail.text()).toContain('Which docs?')
    expect(wrapper.find('.thread-entry').exists()).toBe(false)
    await getButton(wrapper, 'Reply').trigger('click')
    expect(
      tail.get('.reply-composer').find('input[type="checkbox"], [role="checkbox"]').exists(),
    ).toBe(false)
    await replyField(wrapper).setValue('All of them')
    vi.mocked(replyInThread).mockResolvedValueOnce({
      ...written(3, 0),
      reply_to: null,
      reply_to_request: id,
    })
    await tail.get('.reply-composer').trigger('submit')
    await flushPromises()
    expect(replyInThread).toHaveBeenCalledWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'All of them',
      reply_to_request: id,
    })
    // The field has gone and Reply waits on the read disabled: the question, the thread's
    // root, holds the focus rather than the page, and Reply has it back once the card is read.
    expect(getButton(wrapper, 'Reply').attributes('disabled')).toBeDefined()
    expect(document.activeElement).toBe(wrapper.get('.thread-question .request-card').element)
    release()
    await flushPromises()
    expect(document.activeElement).toBe(getButton(wrapper, 'Reply').element)
  })

  it('still shows a reply when its question could not be read', () => {
    const under = root(2, { reply_to_request: 'unread-question', body: 'Which docs?' })
    const wrapper = open(card([under]), { questionsUnread: true })
    expect(wrapper.get('.thread-row').text()).toContain('Which docs?')
    expect(wrapper.get('.thread-row').text()).toContain(
      'Replies to an entry this card could not read',
    )
  })

  // Such a thread took no reply, so what it asked could not be answered. The answer names the
  // reply it is to: the server knows the thread.
  it('takes a reply under an entry it could not read', async () => {
    vi.mocked(replyInThread).mockResolvedValue(written(3, 7))
    const item = card([root(2, { reply_to_request: 'unread-question', body: 'Which docs?' })])
    const wrapper = open(item, { questionsUnread: true })
    const row = wrapper.get('.thread-row')
    await getButton(wrapper, 'Reply').trigger('click')
    await row.get('.reply-composer textarea').setValue('The guide')
    await row.get('.reply-composer').trigger('submit')
    await flushPromises()
    expect(replyInThread).toHaveBeenCalledWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'The guide',
      reply_to: 2,
    })
  })
})

describe('the history tab', () => {
  it.each(['en', 'ru'] as const)(
    'names what a historical decision and a changed answer write in %s',
    (locale) => {
      const { activity } = messages[locale]
      expect(activity.comment_resolved).toBeTruthy()
      expect(activity.comment_reopened).toBeTruthy()
      expect(activity.request_changed).toBeTruthy()
    },
  )
})

describe('discussion entries', () => {
  it('offers the same named Reply icon on a comment, reply, report and question', () => {
    const report = root(3, {
      kind: 'report',
      body: '',
      report: { done: 'Sent the list.', next: 'Review it.' },
    })
    const wrapper = open(card([root(1), reply(2, 1), report]), { questions: [asked()] })
    const actions = wrapper.findAll('button[aria-label="Reply"]')
    expect(actions).toHaveLength(4)
    for (const action of actions) {
      expect(action.text()).toBe('')
      expect(action.attributes('data-tooltip')).toBe('Reply')
      expect(action.get('svg').isVisible()).toBe(true)
    }
  })

  it('counts an entry with its replies once, as the list shows it, and a question as one', () => {
    // Two comments with a reply under one of them, and a question: three entries at the top.
    const replied = card([root(1), reply(2, 1), root(3)])
    expect(count(open(replied, { questions: [asked()] }))).toBe('3')
    expect(count(open(card([root(1), reply(2, 1)])))).toBe('1')
  })

  it('shows all entries without a status filter', () => {
    const entry = requestEntry()
    const wrapper = open(card([root(1), root(2)]), { questions: [entry] })
    expect(wrapper.findAll('.thread-entry')).toHaveLength(2)
    expect(wrapper.find('[aria-label="Threads to show"]').exists()).toBe(false)
    const actions = wrapper
      .findAll('.thread-entry button')
      .map((button) => button.attributes('aria-label') ?? button.text())
    expect(actions).toContain('Reply')
    expect(actions).not.toContain('Resolve')
    expect(actions).not.toContain('Reopen')
  })
})
