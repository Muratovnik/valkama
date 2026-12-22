/**
 * An open question's card read as one screen. What its content shows in full is not said in the
 * question's own words over it as well, and one button at a time is the main one: the agent's
 * proposal, or Put off while the person chooses a day of their own.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import InputRequestsHub from '@/features/input-requests/components/InputRequestsHub.vue'
import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import { fetchInputRequests } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'

import { requestList } from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { answerField, asked, groupAsked, waitingWrite } from '../support/purposeQuestions.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  fetchInputRequests: vi.fn(),
}))

residentView(requestListView)
const wrappers: VueWrapper[] = []
beforeEach(() => {
  vi.resetAllMocks()
})
afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
})

async function open(entry: InputRequestEntry) {
  vi.mocked(fetchInputRequests).mockResolvedValue(requestList([entry]))
  const wrapper = mount(InputRequestsHub, {
    props: { open: true },
    attachTo: document.body,
    global: { plugins: [createAppI18n('en')], stubs: { teleport: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}

const cardText = async (entry: InputRequestEntry) => {
  const wrapper = await open(entry)
  return wrapper.get('.request-card').text()
}

const CARD = { reference: 'MAIN-3', title: 'Exports' }
const conditions = () =>
  asked('condition', [answerField('allow', 'allow', 'keep')], {
    action: waitingWrite(
      'condition',
      {
        removed: [{ id: 'step-1', text: 'Check long lists' }],
        rewritten: [{ id: 'step-2', from: 'Write it', to: 'Write every field' }],
      },
      { reason: 'another task checks them' },
    ),
    prompt_message: {
      key: 'steps_asked',
      values: {
        ...CARD,
        kind: 'goal',
        removed: ['Check long lists'],
        rewritten: [{ from: 'Write it', to: 'Write every field' }],
        reason: 'another task checks them',
      },
    },
  })
const close = () =>
  asked('confirm', [answerField('confirm', 'confirm', 'leave')], {
    action: waitingWrite('goal_close', {
      summary: { done: 'Every field is written', next: 'Nothing' },
    }),
    prompt_message: {
      key: 'confirm_agent',
      values: {
        reference: 'MAIN-3',
        kind: 'goal',
        summary: 'Every field is written',
        cancelled: [],
        moved_out: [],
        steps: [],
        hidden: 0,
      },
    },
  })
const cancel = () =>
  asked('cancel', [answerField('cancel', 'cancel', 'keep')], {
    action: waitingWrite(
      'cancel_shared',
      {},
      {
        consent: [
          {
            session: 'codex (session 71aa0000)',
            answer: 'object',
            reason: 'two thirds are done',
            at: '2026-10-24T10:00:00Z',
          },
        ],
      },
    ),
    prompt_message: {
      key: 'cancel_asked',
      values: {
        ...CARD,
        point: 'cancel_shared',
        reason: 'the new export replaced it',
        sessions_asked: false,
        objections: [{ session: 'codex (session 71aa0000)', reason: 'two thirds are done' }],
        unanswered: [],
      },
    },
  })

describe('the words of an open question', () => {
  it.each([
    [
      'a change of conditions',
      conditions,
      ['Check long lists', 'Write every field', 'another task checks them'],
      'An agent proposes changing the conditions of this goal.',
    ],
    [
      'a close',
      close,
      ['Every field is written'],
      'An agent proposes closing it: all work under it is closed.',
    ],
    [
      'a cancel other sessions were asked about',
      cancel,
      ['two thirds are done'],
      'Its reason: the new export replaced it.',
    ],
  ])('about %s say each fact of its content once', async (_about, entry, facts, asks) => {
    const card = await cardText(entry())
    for (const fact of facts) expect(card.split(fact), fact).toHaveLength(2)
    expect(card).toContain(asks)
  })

  it('say over a group’s reason what the agent proposes', async () => {
    const group = groupAsked('later', '2099-02-01')
    group.request.action = waitingWrite('finding', {
      answer: 'later',
      until: '2099-02-01',
      why: 'the fork is not in use yet',
    })
    const wrapper = await open(group)
    expect(wrapper.get('[data-kind-part="why"]').text()).toBe(
      'Why the agent proposes “put off until February 1, 2099”the fork is not in use yet',
    )
  })

  it('keep every fact where the card carries none of it', async () => {
    const bare = conditions()
    delete bare.request.action
    const card = await cardText(bare)
    expect(card).toContain('remove «Check long lists»')
    expect(card).toContain('Its reason: another task checks them.')
  })
})

it('has one main button: the agent’s day, or Put off while a day of one’s own is chosen', async () => {
  const wrapper = await open(groupAsked('later', '2099-02-01'))
  const main = () => wrapper.findAll('.request-card .variant-primary').map((one) => one.text())
  const other = () =>
    present(
      wrapper.findAll('button').find((one) => one.text() === 'Another date…'),
      'Another date…',
    )
  expect(main()).toEqual(['Approve: put off until February 1, 2099'])
  await other().trigger('click')
  await flushPromises()
  expect(main()).toEqual(['Put off'])
  await other().trigger('click')
  await flushPromises()
  expect(main()).toEqual(['Approve: put off until February 1, 2099'])
})
