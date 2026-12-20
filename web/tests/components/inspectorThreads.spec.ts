/**
 * The threads as a person uses them on a card: reading them, and replying with what is kept
 * when a form is set aside and where focus lands after it.
 */
import { defineComponent, h, nextTick } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InspectorDiscussion from '@/widgets/work-item-inspector/components/InspectorDiscussion.vue'
import { provideDraftGuard } from '@/widgets/work-item-inspector/utils/useDraftGuard.ts'

import ReplyComposer from '@/features/discussion-thread/components/ReplyComposer.vue'

import { replyInThread, write } from '@/shared/api/planningApi.ts'
import MarkdownEditor from '@/shared/ui/MarkdownEditor.vue'
import type { EditorSuggestion } from '@/shared/ui/MarkdownEditor.vue'

import { getButton } from '../fixtures/workItem.ts'
import { withSecurityBootstrap } from '../support/request.ts'
import {
  card,
  entryIds,
  heldReread,
  inThread,
  key,
  open,
  plugins,
  reply,
  replyField,
  reread,
  root,
  thread,
  track,
  unmountAll,
  written,
} from '../support/threadCard.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<typeof import('@/shared/api/planningApi.ts')>()),
  replyInThread: vi.fn(),
}))

const task = (reference: string): EditorSuggestion => ({
  key: reference,
  kind: 'task',
  name: reference,
  reference,
  title: '',
  detail: '',
})

beforeEach(() => {
  sessionStorage.clear()
  vi.mocked(replyInThread).mockReset()
})
afterEach(() => {
  unmountAll()
  vi.unstubAllGlobals()
})

describe('a thread on the card', () => {
  it('shows the move only by its comment and opens its exact record in place', async () => {
    const item = card([root(1), root(2)])
    const move = {
      action: 'transitioned' as const,
      detail: 'deferred: until 3 comments: Waiting for notes',
      author: 'worker-b',
      at: '2026-11-03T10:01:00Z',
      identity: { state: 'unconfirmed' as const, source: null, session_id: null, agent_id: null },
    }
    item.events = [
      { ...move, detail: 'ready: Different note' },
      { ...move, related: { comment_id: 2, event_id: 72 } },
    ]
    const wrapper = open(item)
    expect(thread(wrapper, 2).text()).toContain('Waiting for notes')
    expect(thread(wrapper, 1).text()).not.toContain('Waiting for notes')
    expect(wrapper.text()).not.toContain('Different note')
    const toggle = getButton(wrapper, 'State changed to “Deferred” · #72')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(thread(wrapper, 2).text()).toContain('until 3 new comments — Waiting for notes')
    expect(thread(wrapper, 2).text()).toContain(move.author)
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
  })

  it('names its article by the root meta line alone', () => {
    const wrapper = open(card([root(1), root(2)]))
    const name = (id: number) =>
      (thread(wrapper, id).attributes('aria-labelledby') ?? '')
        .split(' ')
        .map((part) => document.querySelector(`[id="${part}"]`)?.textContent?.trim())
        .join(' | ')
    expect(thread(wrapper, 1).element.tagName).toBe('ARTICLE')
    expect(name(1)).toContain('worker-b')
    expect(name(2)).toContain('worker-b')
  })

  it('shows the last two of four replies, and the button opens the rest on the first of them', async () => {
    const wrapper = open(card([root(1), reply(2, 1), reply(3, 1), reply(4, 1), reply(5, 1)]))
    const shownReplies = () => wrapper.findAll('.reply-text').map((entry) => entry.text())
    expect(shownReplies()).toEqual(['Reply 4', 'Reply 5'])
    const toggle = getButton(wrapper, 'Show 2 more replies')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe(
      wrapper.get('.reply-text').element.closest('ol')?.id,
    )
    await toggle.trigger('click')
    await nextTick()
    expect(shownReplies()).toEqual(['Reply 2', 'Reply 3', 'Reply 4', 'Reply 5'])
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(document.activeElement?.id).toBe('thread-comment-2')
  })

  it('shows three replies whole, with nothing to ask for', () => {
    const wrapper = open(card([root(1), reply(2, 1), reply(3, 1), reply(4, 1)]))
    expect(wrapper.findAll('.reply-text')).toHaveLength(3)
    // Nothing controls the list of replies, as the button does where some are held back.
    const list = wrapper.get('.reply-text').element.closest('ol')?.id
    expect(list).toBeTruthy()
    expect(wrapper.find(`[aria-controls="${list}"]`).exists()).toBe(false)
  })

  it('stays in place when a reply arrives while the card is open, and says so', async () => {
    const wrapper = open(card([root(1), root(2)]))
    expect(entryIds(wrapper)).toEqual(['work-report-2', 'work-report-1'])
    expect(thread(wrapper, 1).text()).not.toContain('New reply')
    await wrapper.setProps({ item: card([root(1), root(2), reply(3, 1)]) })
    expect(entryIds(wrapper)).toEqual(['work-report-2', 'work-report-1'])
    expect(thread(wrapper, 1).text()).toContain('New reply')
  })

  it('stands a new thread on top while the card is open', async () => {
    const wrapper = open(card([root(1), root(2)]))
    await wrapper.setProps({ item: card([root(1), root(2), root(3)]) })
    expect(entryIds(wrapper)[0]).toBe('work-report-3')
  })

  it('offers no reply and no mark on a card that cannot be written', () => {
    const wrapper = open(card([root(1), root(2)]), { writable: false })
    expect(
      thread(wrapper, 2)
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual([])
  })
})

describe('where the card cannot be written on', () => {
  it('shows no empty actions on a read-only entry or its reply', () => {
    const wrapper = open(card([root(1), reply(2, 1)]), { writable: false })
    expect(
      thread(wrapper, 1)
        .findAll('button')
        .map((button) => button.text()),
    ).toEqual([])
  })
})

describe('replying', () => {
  it('leaves a form for the very icon that opened it, in a thread of several', async () => {
    const wrapper = open(card([root(1), reply(2, 1), reply(3, 1)]))
    const onReply = thread(wrapper, 1).findAll('.reply button[aria-label="Reply"]')[1]
    if (!onReply) throw new Error('No Reply on the second reply')
    await onReply.trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(replyField(wrapper).element)
    key(replyField(wrapper), 'Escape')
    await flushPromises()
    expect(document.activeElement).toBe(onReply.element)
  })

  it('sends under the root, closes the field and lands on the new reply once it is read', async () => {
    const item = card([root(1), reply(2, 1)])
    const { read, release } = heldReread()
    const wrapper = open(item, { reread: read })
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await nextTick()
    expect(document.activeElement).toBe(replyField(wrapper).element)
    await replyField(wrapper).setValue('My answer')
    vi.mocked(replyInThread).mockResolvedValueOnce(written(3, 1))
    key(replyField(wrapper), 'Enter', { ctrlKey: true })
    await flushPromises()
    expect(replyInThread).toHaveBeenCalledWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'My answer',
      reply_to: 1,
    })
    expect(wrapper.find('textarea[aria-label="Your reply"]').exists()).toBe(false)
    expect(read).toHaveBeenCalledTimes(1)
    // Not read yet, and Reply waits on the read disabled: the thread holds the focus meanwhile,
    // rather than the page.
    expect(inThread(wrapper, 1, 'Reply').attributes('disabled')).toBeDefined()
    expect(document.activeElement?.id).toBe('work-report-1')
    await wrapper.setProps({
      item: card([root(1), reply(2, 1), reply(3, 1, { by_person: true })]),
    })
    await flushPromises()
    expect(document.activeElement?.id).toBe('work-report-1')
    release()
    await flushPromises()
    expect(document.activeElement?.id).toBe('thread-comment-3')
    expect(thread(wrapper, 1).text()).not.toContain('New reply')
  })

  it('keeps the words and says why when the write fails', async () => {
    const wrapper = open(card([root(1)]))
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('My answer')
    vi.stubGlobal(
      'fetch',
      withSecurityBootstrap(async () =>
        Response.json(
          { error: { code: 'revision_conflict', message: 'This task changed.' } },
          { status: 409 },
        ),
      ),
    )
    const refusal = await write('/api/planning/work-item/comment', {}).catch(
      (error: unknown) => error,
    )
    vi.mocked(replyInThread).mockRejectedValueOnce(refusal)
    await thread(wrapper, 1).get('.reply-composer').trigger('submit')
    await flushPromises()
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('My answer')
    expect(thread(wrapper, 1).get('[role="alert"]').text()).toContain('The task changed.')
    await getButton(wrapper, 'Refresh task').trigger('click')
    expect(wrapper.emitted('refresh')).toHaveLength(1)
  })

  it('closes an empty field on Escape, keeps the card, and comes back to Reply', async () => {
    const wrapper = open(card([root(1)]))
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await nextTick()
    const card$ = vi.fn()
    document.addEventListener('keydown', card$)
    key(replyField(wrapper), 'Escape')
    await flushPromises()
    document.removeEventListener('keydown', card$)
    expect(wrapper.find('textarea[aria-label="Your reply"]').exists()).toBe(false)
    expect(card$).not.toHaveBeenCalled()
    expect(document.activeElement?.id).toBe('thread-reply-comment-1')
  })

  it('asks about a field with words in it on Escape, and keeps the key from the card', async () => {
    const wrapper = open(card([root(1)]))
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('Words')
    const card$ = vi.fn()
    document.addEventListener('keydown', card$)
    key(replyField(wrapper), 'Escape')
    await flushPromises()
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('Words')
    expect(wrapper.find('.confirm-strip').exists()).toBe(true)
    expect(document.activeElement?.textContent?.trim()).toBe('Keep writing')
    // Back in the field, a second Escape answers the question with keep.
    key(replyField(wrapper), 'Escape')
    await flushPromises()
    document.removeEventListener('keydown', card$)
    expect(wrapper.find('.confirm-strip').exists()).toBe(false)
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('Words')
    expect(card$).not.toHaveBeenCalled()
  })

  it('asks before Cancel drops words, and answering stay keeps them', async () => {
    const wrapper = open(card([root(1)]))
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('Words')
    await getButton(wrapper, 'Cancel').trigger('click')
    // Nothing has been sent yet: the question is about the draft, not a reply to delete.
    expect(wrapper.get('.confirm-strip').text()).toContain('Discard this draft reply?')
    await getButton(wrapper, 'Keep writing').trigger('click')
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('Words')
    await getButton(wrapper, 'Cancel').trigger('click')
    await getButton(wrapper, 'Discard draft').trigger('click')
    await flushPromises()
    expect(wrapper.find('textarea[aria-label="Your reply"]').exists()).toBe(false)
    expect(thread(wrapper, 1).text()).not.toContain('Draft')
    await inThread(wrapper, 1, 'Reply').trigger('click')
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('')
  })

  it('keeps the draft when another thread opens its field, and marks whose it is', async () => {
    const wrapper = open(card([root(1), root(2)]))
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('First words')
    await inThread(wrapper, 2, 'Reply').trigger('click')
    expect(wrapper.findAll('textarea[aria-label="Your reply"]')).toHaveLength(1)
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('')
    expect(thread(wrapper, 1).text()).toContain('Draft')
    await inThread(wrapper, 1, 'Reply').trigger('click')
    expect((replyField(wrapper).element as HTMLTextAreaElement).value).toBe('First words')
    expect(thread(wrapper, 1).text()).not.toContain('Draft')
  })

  // The connection contract's "Mentions": a reply takes `mentions` as a root does, and a
  // number in the text tells nobody. The choice is the draft's, so it outlives the field.
  it('tells the task chosen from its @ list, not one typed, even after the field was set aside', async () => {
    const item = card([root(1), root(2)])
    const wrapper = open(item)
    await inThread(wrapper, 1, 'Reply').trigger('click')
    const field = wrapper.getComponent(ReplyComposer).getComponent(MarkdownEditor)
    field.vm.$emit('chose', task('MAIN-7'))
    await replyField(wrapper).setValue('Ask MAIN-7, not MAIN-8')
    await inThread(wrapper, 2, 'Reply').trigger('click')
    await inThread(wrapper, 1, 'Reply').trigger('click')
    vi.mocked(replyInThread).mockResolvedValueOnce(written(3, 1))
    key(replyField(wrapper), 'Enter', { ctrlKey: true })
    await flushPromises()
    expect(replyInThread).toHaveBeenCalledWith({
      intent_id: expect.any(String),
      id: item.work_item_id,
      body: 'Ask MAIN-7, not MAIN-8',
      reply_to: 1,
      mentions: ['MAIN-7'],
    })
  })

  it('counts a reply set aside as a draft the card asks about before leaving', async () => {
    let unsaved: readonly string[] = []
    const Host = defineComponent({
      setup() {
        const guard = provideDraftGuard()
        return () => {
          unsaved = guard.unsaved.value
          return h(InspectorDiscussion, { item: card([root(1), root(2)]), reread, writable: true })
        }
      },
    })
    const wrapper = mount(Host, { attachTo: document.body, global: { plugins } })
    track(wrapper)
    await inThread(wrapper, 1, 'Reply').trigger('click')
    await replyField(wrapper).setValue('Words')
    await flushPromises()
    await inThread(wrapper, 2, 'Reply').trigger('click')
    expect(unsaved).toEqual(['reply'])
  })
})
