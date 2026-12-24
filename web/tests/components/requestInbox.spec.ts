/**
 * «Needs my answer» as one inbox: everything that waits for the owner stands under its tab with
 * its number, a number that is not the whole says so, a session waiting in its client is a row
 * among what to answer, and the owner's answers of the last day can be read and corrected there.
 * The oracle is its passage of DESIGN.md.
 */
import { flushPromises, mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { requestListView } from '@/features/input-requests/utils/requestListView.ts'

import {
  changeInputRequestAnswer,
  fetchInputRequest,
  fetchInputRequests,
} from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry, WaitingSession } from '@/shared/api/inputRequestModel.ts'
import { validateLiveFrame } from '@/shared/api/liveFrameModel.ts'
import { fetchSpaceChanges, fetchTurnResults } from '@/shared/api/turnResultApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { deferred } from '../fixtures/workItem.ts'
import { inboxTab } from '../support/inboxMenu.ts'
import {
  answered,
  requestEntry,
  requestList,
  twoQuestions,
  waitingOf,
  waitingSession,
} from '../support/inputRequests.ts'
import { present } from '../support/present.ts'
import { answer } from '../support/radioAnswers.ts'
import { asksBeforeLeaving, showRow } from '../support/requestsHost.ts'
import { RequestsShell } from '../support/requestsShell.ts'
import { residentView } from '../support/residentView.ts'

vi.mock('@/shared/api/inputRequestApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/inputRequestApi.ts')>()),
  changeInputRequestAnswer: vi.fn(),
  fetchInputRequest: vi.fn(),
  fetchInputRequests: vi.fn(),
}))
vi.mock('@/shared/api/turnResultApi.ts', async (original) => ({
  ...(await original<typeof import('@/shared/api/turnResultApi.ts')>()),
  fetchSpaceChanges: vi.fn(),
  fetchTurnResults: vi.fn(),
}))

const NOW = Date.parse('2026-10-24T12:00:00Z')
const STORE = requestEntry().target.space_ref.data_scope_id
const wrappers: VueWrapper[] = []
residentView(requestListView)

/** A result in review, which is accepted rather than answered. */
function result(): InputRequestEntry {
  const entry = requestEntry()
  entry.request = {
    ...entry.request,
    request_id: '33333333-3333-4333-8333-333333333333',
    title: 'Check the export',
    purpose: 'review',
  }
  return entry
}
const yesterday = () => {
  const entry = answered(requestEntry())
  entry.request = { ...entry.request, title: 'Pick a region' }
  return entry
}
const byAgent = () => {
  const entry = answered(result(), 'codex')
  entry.request = { ...entry.request, purpose: null, title: 'Settled by an agent' }
  return entry
}
/** Yesterday's answer after its own correction to No. */
function corrected(entry: InputRequestEntry): InputRequestEntry {
  const { revision } = entry.request
  return {
    ...entry,
    request: {
      ...entry.request,
      answers: { proceed: false },
      answer_version: 2,
      revision: revision + 1,
      history: [
        {
          version: 1,
          answers: { proceed: true },
          own: {},
          field_notes: {},
          note: null,
          answered_by: 'user',
          by_person: true,
          answered_at: '2026-10-24T11:00:00Z',
        },
      ],
    },
  }
}
/** What the pending read brings; the day's answers are a read of their own. */
function serve(
  items: InputRequestEntry[],
  sessions: WaitingSession[] | null = [],
  day: InputRequestEntry[] = [],
) {
  vi.mocked(fetchInputRequests).mockImplementation(async ({ status } = {}) => {
    if (status === 'answered') return { ...requestList(day), waiting: null }
    const waiting = waitingOf(items, sessions ?? [])
    return { ...requestList(items), waiting: { ...waiting, sessions } }
  })
}
async function open(locale: 'en' | 'ru' = 'en') {
  const wrapper = mount(RequestsShell, {
    props: { open: true, primaryScopeId: STORE },
    attachTo: document.body,
    global: { plugins: [createAppI18n(locale)], stubs: { teleport: true, OpenAction: true } },
  })
  wrappers.push(wrapper)
  await flushPromises()
  return wrapper
}
const tabs = (wrapper: VueWrapper) => wrapper.findAll('[role="tab"]').map((tab) => tab.text())
const chosen = (wrapper: VueWrapper) =>
  wrapper.get('[role="tab"][aria-selected="true"]').text().split(' ')[0]
const rows = (wrapper: VueWrapper) =>
  wrapper
    .findAll('.request-row')
    .filter((row) => row.isVisible())
    .map((row) => row.get('.request-row-title').text())
const press = async (wrapper: VueWrapper, name: string) => {
  await present(
    wrapper
      .findAll('button')
      .find((button) => (button.attributes('aria-label') ?? button.text()) === name),
    name,
  ).trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  vi.resetAllMocks()
  vi.mocked(fetchTurnResults).mockResolvedValue({ items: [], has_more: false })
  vi.mocked(fetchSpaceChanges).mockResolvedValue({
    items: [],
    cursor: 5,
    anchor: 'a'.repeat(64),
    reset: false,
    has_more: false,
  })
})
afterEach(async () => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  await flushPromises()
  vi.useRealTimers()
})

describe('what waits, by tab', () => {
  it('puts each thing under its tab, and only what waits for the owner in the rail’s number', async () => {
    const at = '2026-10-24T11:00:00Z'
    serve([...twoQuestions(), result()], [waitingSession()])
    vi.mocked(fetchSpaceChanges).mockResolvedValue({
      items: [{ reference: 'TASK-7', event_id: 6, action: 'commit_attached', at }],
      cursor: 6,
      anchor: 'a'.repeat(64),
      reset: false,
      has_more: false,
    })
    const wrapper = await open()
    expect(tabs(wrapper)).toEqual(['Answer 3', 'Accept 1', 'Triage 0', 'New 1', 'Decided'])
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 4, incomplete: false }])
    expect(rows(wrapper)).toEqual(['Newer question', 'Older question'])
    expect(wrapper.get('[data-waiting-session]').isVisible()).toBe(true)
    await inboxTab(wrapper, 'Accept').trigger('click')
    expect(rows(wrapper)).toEqual(['Check the export'])
    expect(wrapper.find('[data-waiting-session]').exists()).toBe(false)
  })

  it('opens on the results to accept when nothing waits for an answer, once', async () => {
    serve([result()])
    const wrapper = await open()
    expect(chosen(wrapper)).toBe('Accept')
    await inboxTab(wrapper, 'Answer').trigger('click')
    await press(wrapper, 'Refresh')
    // The reader's own choice stands through the reads after it.
    expect(chosen(wrapper)).toBe('Answer')
    expect(wrapper.text()).toContain('No questions need your answer.')
  })

  it('says that a number is not the whole when the sessions could not be read', async () => {
    serve(twoQuestions(), null)
    const wrapper = await open('ru')
    expect(tabs(wrapper).slice(0, 2)).toEqual(['Ответить 2+', 'Принять 0'])
    expect(wrapper.text()).toContain('Не удалось прочитать, какие сессии ждут в своём клиенте.')
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 2, incomplete: true }])
  })

  it('keeps what one source of the news found as a floor when the other failed', async () => {
    serve([])
    vi.mocked(fetchTurnResults).mockRejectedValue(new Error('offline'))
    const wrapper = await open()
    expect(inboxTab(wrapper, 'New').text()).toBe('New 0+')
    vi.mocked(fetchSpaceChanges).mockRejectedValue(new Error('offline'))
    await inboxTab(wrapper, 'New').trigger('click')
    await press(wrapper, 'Refresh')
    expect(inboxTab(wrapper, 'New').text()).toBe('New ?')
  })
})

describe('a session waiting in its client', () => {
  it('says why and for how long, and leads to its task', async () => {
    serve(
      [],
      [
        waitingSession(),
        waitingSession({
          session: '88888888-8888-4888-8888-888888888888',
          title: null,
          reason: 'permission',
          since: '2026-10-24T10:00:00Z',
          reference: null,
          task: null,
          space_ref: null,
        }),
      ],
    )
    const wrapper = await open('ru')
    const rows = wrapper.findAll('[data-waiting-session]')
    expect(rows).toHaveLength(2)
    const [asked, permission] = rows.map((row) => row.text().replaceAll(/\s+/gu, ' '))
    expect(asked).toContain('Rename the export')
    expect(asked).toContain('ждёт ответа')
    expect(asked).not.toContain('разрешения')
    expect(asked).toContain('6 мин')
    expect(permission).toContain('ждёт разрешения')
    expect(permission).toContain('2 ч')
    expect(permission).toContain('Сессия без привязки к задаче')
    // Sessions alone are something to answer: the section does not call itself empty over them.
    expect(wrapper.text()).not.toContain('Нет вопросов')
    await present(rows[0], 'row').get('a').trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual([
      expect.objectContaining({ reference: 'TASK-7' }),
    ])
  })

  it('leaves at once when the live stream says that its client was answered', async () => {
    const waiting = waitingSession()
    const frame = (turn: object) =>
      validateLiveFrame({ spaces: [], elsewhere: [], turns: { [waiting.session]: turn } })
    const live = useLiveWorkStore()
    live.accept(frame({ state: 'waiting', since: waiting.since, wait_reason: 'question' }))
    serve([], [waiting])
    const wrapper = await open()
    const reads = vi.mocked(fetchInputRequests).mock.calls.length
    // A frame that says what the last read did asks for nothing.
    live.accept(frame({ state: 'waiting', since: waiting.since, wait_reason: 'question' }))
    await flushPromises()
    expect(fetchInputRequests).toHaveBeenCalledTimes(reads)
    serve([])
    live.accept(frame({ state: 'working', since: '2026-10-24T12:00:00Z' }))
    await flushPromises()
    expect(wrapper.find('[data-waiting-session]').exists()).toBe(false)
    expect(wrapper.emitted('count')?.at(-1)).toEqual([{ value: 0, incomplete: false }])
  })
})

describe('the answers of the last day', () => {
  it('are read when their fold is opened, and only the person’s own', async () => {
    serve([], [], [yesterday(), byAgent()])
    const wrapper = await open()
    const statuses = () =>
      vi.mocked(fetchInputRequests).mock.calls.map(([options]) => options?.status)
    expect(statuses()).not.toContain('answered')
    await press(wrapper, 'Answered in the last day')
    expect(vi.mocked(fetchInputRequests).mock.calls.at(-1)?.[0]).toMatchObject({
      status: 'answered',
      answeredAfter: '2026-10-23T12:00:00.000Z',
    })
    expect(wrapper.text()).toContain('Answered in the last day (1)')
    expect(rows(wrapper)).toEqual(['Pick a region'])
  })

  it('can be corrected there, against the version that was read', async () => {
    const entry = yesterday()
    serve([], [], [entry])
    const wrapper = await open()
    await press(wrapper, 'Answered in the last day')
    await showRow(wrapper, 'Pick a region')
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'No')
    const revised = corrected(entry)
    vi.mocked(changeInputRequestAnswer).mockResolvedValue(revised)
    vi.mocked(fetchInputRequest).mockResolvedValue(revised)
    serve([], [], [revised])
    await press(wrapper, 'Save change')
    expect(vi.mocked(changeInputRequestAnswer).mock.calls[0]?.slice(0, 2)).toEqual([
      entry,
      { proceed: false },
    ])
    expect(rows(wrapper)).toEqual(['Pick a region'])
    expect(wrapper.get('.request-option.is-chosen').text()).toContain('No')
  })

  it('take one’s own correction for no conflict when it lands with the section out of sight', async () => {
    const entry = yesterday()
    const revised = corrected(entry)
    serve([], [], [entry])
    vi.mocked(fetchInputRequest).mockResolvedValue(entry)
    const wrapper = await open()
    await press(wrapper, 'Answered in the last day')
    await showRow(wrapper, 'Pick a region')
    await press(wrapper, 'Change answer')
    await answer(wrapper, 'No')
    const write = deferred<InputRequestEntry>()
    vi.mocked(changeInputRequestAnswer).mockReturnValue(write.promise)
    await press(wrapper, 'Save change')
    await wrapper.setProps({ hidden: true })
    await flushPromises()
    serve([], [], [revised])
    vi.mocked(fetchInputRequest).mockResolvedValue(revised)
    write.resolve(revised)
    await flushPromises()
    await wrapper.setProps({ hidden: false })
    await flushPromises()
    const card = await showRow(wrapper, 'Pick a region')
    expect(card.text()).not.toContain('Check status')
    expect(card.get('.request-option.is-chosen').text()).toContain('No')
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('say when they could not be read', async () => {
    serve([])
    const wrapper = await open()
    vi.mocked(fetchInputRequests).mockRejectedValue(new Error('offline'))
    await press(wrapper, 'Answered in the last day')
    expect(wrapper.text()).toContain('Answers of the last day could not be read.')
    expect(wrapper.text()).not.toContain('No answers in the last day.')
  })
})
