/**
 * The conversations of the left panel, before any of them is drawn: which there are, in what
 * order, what each is said to be doing, and the words of its line and its sentence.
 */
import { createI18n } from 'vue-i18n'

import { describe, expect, it } from 'vitest'

import { conversations, holdsWords, underWay } from '@/widgets/app-nav/utils/conversations.ts'
import type { Conversation } from '@/widgets/app-nav/utils/conversations.ts'
import {
  conversationLine,
  conversationSentence,
  conversationSign,
} from '@/widgets/app-nav/utils/conversationWords.ts'

import type { LiveFrame, LiveSession } from '@/shared/api/liveFrameModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import type { ShownRow, ShownSpace } from '@/shared/lib/liveWorkRows.ts'

import { liveRow, liveSession, liveSpace } from './support/liveFrame.ts'

const NOW = Date.parse('2026-11-10T12:00:00Z')
const MINUTE = 60_000
const ago = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString()
const ID = (tail: string) => `00000000-0000-4000-8000-00000000${tail}`
const by = (tail: string) => ({ executor: liveSession(ID(tail)).executor })

const row = (reference: string, overrides: Partial<ShownRow> = {}): ShownRow =>
  ({ ...liveRow(reference, overrides), fading: false, ...overrides }) as ShownRow
const space = (rows: ShownRow[], sessions: LiveSession[] = [], key = 'MAIN'): ShownSpace => ({
  ...liveSpace(key, [], { sessions }),
  rows,
})
const turn = (state: 'waiting' | 'working', minutes: number, extra = {}) => ({
  state,
  since: ago(minutes),
  ...extra,
})
type Turns = LiveFrame['turns']
const list = (rows: ShownRow[], sessions: LiveSession[] = [], turns: Turns = {}) =>
  conversations([space(rows, sessions)], [], turns)
/** A session by the last four figures of its id, a task no session is behind by its number. */
const names = (rows: Conversation[]) =>
  rows.map(({ session, tasks }) => (session ? session.slice(-4) : tasks[0].reference))

describe('which conversations there are', () => {
  it('makes one row of a session, whatever tasks it holds, the one it works on first', () => {
    const [only, ...others] = list(
      [
        row('MAIN-1', { ...by('0001'), state: 'held', updated_at: ago(1) }),
        row('MAIN-2', { ...by('0001'), state: 'working', updated_at: ago(9) }),
        row('MAIN-3', { ...by('0001'), state: 'waiting', updated_at: ago(5) }),
      ],
      [liveSession(ID('0001'), { title: 'Compare two exports' })],
    )
    expect(others).toEqual([])
    expect(only.title).toBe('Compare two exports')
    expect(only.tasks.map(({ reference }) => reference)).toEqual(['MAIN-2', 'MAIN-3', 'MAIN-1'])
  })

  it('gives a task whose session is not known a row of its own, and a mere parent none', () => {
    const rows = list([
      row('MAIN-1', { kind: 'goal' }),
      row('MAIN-2', { state: 'held' }),
      row('MAIN-3', { pinned: true }),
    ])
    expect(names(rows).sort()).toEqual(['MAIN-2', 'MAIN-3'])
    expect(rows.every(({ session }) => session === null)).toBe(true)
  })

  it('lists every space and the sessions outside any, each with its space', () => {
    const rows = conversations(
      [
        space([row('MAIN-1', { ...by('0001'), state: 'working' })]),
        space([], [liveSession(ID('0002'))], 'NEXT'),
      ],
      [liveSession(ID('0003'), { folder: 'scratch' })],
      {},
    )
    const places = Object.fromEntries(rows.map((one) => [one.session?.slice(-4), one.spaceKey]))
    expect(places).toEqual({ '0001': 'MAIN', '0002': 'NEXT', '0003': '' })
  })
})

describe('the order', () => {
  it('puts what asks a person first, then the pinned by number, then work, then the latest', () => {
    const rows = list(
      [
        row('MAIN-12', { ...by('0004'), pinned: true }),
        row('MAIN-7', { pinned: true }),
        row('MAIN-3', { ...by('0002'), state: 'working' }),
      ],
      ['0001', '0002', '0003', '0004', '0005', '0006'].map((tail) => liveSession(ID(tail))),
      {
        [ID('0001')]: turn('waiting', 2),
        [ID('0002')]: turn('working', 40),
        [ID('0003')]: turn('waiting', 90, { wait_reason: 'question' }),
        [ID('0004')]: turn('waiting', 300),
        [ID('0005')]: turn('working', 3),
        [ID('0006')]: turn('waiting', 1),
      },
    )
    expect(names(rows)).toEqual(['0003', 'MAIN-7', '0004', '0005', '0002', '0006', '0001'])
  })

  it('takes the time from the session’s own turn, not from a change to its task', () => {
    const rows = list(
      [
        row('MAIN-1', { ...by('0001'), state: 'waiting', updated_at: ago(0) }),
        row('MAIN-2', { ...by('0002'), state: 'waiting', updated_at: ago(600) }),
      ],
      [],
      { [ID('0001')]: turn('waiting', 60), [ID('0002')]: turn('waiting', 5) },
    )
    expect(names(rows)).toEqual(['0002', '0001'])
  })
})

const doing = (sessions: LiveSession[], turns: Turns, rows: ShownRow[] = []) => {
  const [first] = list(rows, sessions, turns)
  return first.state
}

describe('what a conversation is doing', () => {
  const one = liveSession(ID('0001'))

  it('is at work, asks or has answered by its own turn, whatever its task says', () => {
    const held = [row('MAIN-1', { ...by('0001'), state: 'held' })]
    expect(doing([one], { [ID('0001')]: turn('working', 1) }, held)).toBe('working')
    expect(doing([one], { [ID('0001')]: turn('waiting', 1) }, held)).toBe('turnComplete')
    expect(
      doing([one], { [ID('0001')]: turn('waiting', 1, { wait_reason: 'permission' }) }, held),
    ).toBe('asks')
  })

  it('has its agents at work after its own turn is over', () => {
    const busy = liveSession(ID('0001'), { agents: 2 })
    expect(doing([busy], { [ID('0001')]: turn('waiting', 1) })).toBe('agents')
  })

  it('claims no answer where no turn of it was seen', () => {
    expect(doing([one], {})).toBe('waiting')
    expect(doing([liveSession(ID('0001'), { state: 'working' })], {})).toBe('working')
  })

  it('is over once every task of it has left the frame', () => {
    const [gone] = list([row('MAIN-1', { ...by('0001'), state: 'working', fading: true })])
    expect(gone.state).toBe('ended')
    expect(gone.tasks.map(({ reference }) => reference)).toEqual(['MAIN-1'])
  })
})

it('counts as under way what works, whose agents work and what asks, and nothing else', () => {
  const rows = list(
    [row('MAIN-1', { pinned: true }), row('MAIN-2', { state: 'held' })],
    [
      liveSession(ID('0001'), { state: 'working' }),
      liveSession(ID('0002'), { asks: true }),
      liveSession(ID('0003'), { agents: 1 }),
      liveSession(ID('0004')),
    ],
    { [ID('0003')]: turn('waiting', 4), [ID('0004')]: turn('waiting', 4) },
  )
  expect(rows).toHaveLength(6)
  expect(underWay(rows)).toBe(3)
})

it('is found by its name, a task’s title or number, its space and its folder', () => {
  const [found] = list(
    [row('MAIN-31', { ...by('0001'), state: 'working', title: 'Export the answers' })],
    [liveSession(ID('0001'), { folder: 'example-folder' })],
  )
  for (const query of ['quarterly', 'export the', 'main-31', 'main space', 'example-folder', ''])
    expect(holdsWords(found, 'Quarterly report', query), query).toBe(true)
  expect(holdsWords(found, 'Quarterly report', 'payroll')).toBe(false)
})

function wordsIn(locale: 'en' | 'ru') {
  const { global } = createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'en',
    messages,
    pluralRules,
  })
  return {
    d: (value: Date, format: Record<string, string>) => global.d(value, format),
    stateName: (task: ShownRow) => task.state_name,
    t: (key: string, values: Record<string, unknown> = {}, plural?: number) =>
      plural === undefined ? global.t(key, values) : global.t(key, values, plural),
  }
}

describe('the words of a row', () => {
  const words = wordsIn('en')
  const reading = { now: NOW, seen: false, stale: false }
  const tasks = [
    row('MAIN-1', { ...by('0001'), state: 'working', title: 'Export the answers' }),
    row('MAIN-2', { ...by('0001'), state: 'held', title: 'Name the form' }),
  ]
  const busy = liveSession(ID('0001'), { agents: 3 })
  const working = list(tasks, [busy], { [ID('0001')]: turn('working', 65) })[0]
  const answered = list(tasks, [liveSession(ID('0001'))], {
    [ID('0001')]: turn('waiting', 8),
  })[0]

  it('spends no word on work under way, whose sign turns, and says how long and on what', () => {
    expect(conversationSign(working, reading)).toBe('working')
    expect(conversationLine(words, working, reading)).toEqual({
      agents: 3,
      more: 1,
      place: '',
      span: '1\u{A0}h',
      state: '',
      task: 'MAIN-1',
    })
  })

  it('says an answer as news until the reader has opened it, then only how long ago', () => {
    expect(conversationSign(answered, reading)).toBe('waiting')
    expect(conversationLine(words, answered, reading)).toMatchObject({
      state: 'answered',
      span: '8\u{A0}min',
    })
    const seen = { ...reading, seen: true }
    expect(conversationSign(answered, seen)).toBeNull()
    expect(conversationLine(words, answered, seen)).toMatchObject({
      state: '',
      span: '8\u{A0}min',
    })
  })

  it.each([
    ['permission', 'awaiting permission'],
    ['question', 'awaiting an answer'],
    ['quota', 'awaiting quota confirmation'],
  ] as const)('names what a %s waits for', (wait_reason, said) => {
    const [asking] = list([], [busy], {
      [ID('0001')]: turn('waiting', 1, { wait_reason }),
    })
    expect(conversationSign(asking, reading)).toBe('asks')
    expect(conversationLine(words, asking, reading).state).toBe(said)
  })

  it('says where a conversation on no task runs: its space, or its folder outside any', () => {
    const lone = liveSession(ID('0001'), { folder: 'scratch' })
    const [inside] = list([], [lone])
    const [outside] = conversations([], [lone], {})
    expect(conversationLine(words, inside, reading)).toMatchObject({
      place: 'MAIN space',
      task: '',
    })
    expect(conversationLine(words, outside, reading).place).toBe('scratch')
  })

  it('claims nothing current while the connection is lost', () => {
    const stale = { ...reading, stale: true }
    expect(conversationSign(working, stale)).toBeNull()
    expect(conversationLine(words, working, stale)).toMatchObject({
      agents: 0,
      span: '',
      state: 'Activity unavailable',
      task: 'MAIN-1',
    })
  })

  it('says all of it in the sentence, with every task by its name', () => {
    expect(conversationSentence(words, working, reading)).toBe(
      'working 1\u{A0}h, 3 agents, MAIN-1 Export the answers, MAIN-2 Name the form',
    )
    expect(conversationSentence(wordsIn('ru'), working, reading)).toBe(
      'работает 1\u{A0}ч, 3\u{A0}агента, MAIN-1 Export the answers, MAIN-2 Name the form',
    )
  })

  it('names a pinned task nobody works on by its state, once', () => {
    const [pinned] = list([row('MAIN-20', { pinned: true, state_name: 'Backlog', title: 'Notes' })])
    expect(conversationLine(words, pinned, reading)).toMatchObject({
      more: 0,
      state: 'Backlog',
      task: 'MAIN-20',
    })
    expect(conversationSentence(words, pinned, reading)).toBe('Backlog, pinned')
  })
})
