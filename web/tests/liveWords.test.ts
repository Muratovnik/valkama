/**
 * The words a row of the side panel's list says: the fields its hint is built from, and the
 * sentence its accessible name says, which keeps every fact the hint's lines hold.
 */
import { createI18n } from 'vue-i18n'

import { describe, expect, it } from 'vitest'

import type { ItemEntry, LiveEntry } from '@/widgets/app-nav/utils/liveList.ts'
import {
  longFoldLabel,
  rowHidden,
  rowLine,
  rowSentence,
  rowStatus,
} from '@/widgets/app-nav/utils/liveWords.ts'
import type { Words } from '@/widgets/app-nav/utils/liveWords.ts'

import { messages, pluralRules } from '@/shared/i18n/index.ts'

import { liveRow, liveSession } from './support/liveFrame.ts'

const NOW = Date.parse('2026-11-10T12:00:00Z')
const MINUTE = 60_000
const ago = (milliseconds: number) => new Date(NOW - milliseconds).toISOString()

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  fallbackLocale: 'en',
  messages,
  pluralRules,
})
const words: Words = {
  d: (value, format) => i18n.global.d(value, format),
  stateName: (row) => row.state_name,
  t: (key, values, plural) =>
    plural === undefined
      ? i18n.global.t(key, values ?? {})
      : i18n.global.t(key, values ?? {}, plural),
}

/** An item of the frame, with the goal of its parent when it has one. */
function item(reference: string, goal: string | null, overrides = {}): ItemEntry {
  return {
    goal,
    kind: 'item',
    row: { ...liveRow(reference, overrides), fading: false } as ItemEntry['row'],
  }
}

describe('the hint a row adds to what it draws', () => {
  it('says a one-line row’s state with how long, and not its goal, which the row draws', () => {
    const entry = item('MAIN-1', 'Structured answers', {
      state: 'working',
      since: ago(5 * MINUTE),
      agents: 1,
    })
    expect(rowHidden(words, entry, NOW, 1)).toBe('working · 5\u{A0}min')
  })

  it('says nothing for a two-line row, which draws its state and its goal on its second line', () => {
    const entry = item('MAIN-1', 'Structured answers', {
      state: 'working',
      since: ago(5 * MINUTE),
      agents: 1,
    })
    expect(rowHidden(words, entry, NOW, 2)).toBe('')
  })

  it('says a state with no time as the state alone, and nothing under a minute', () => {
    const entry = item('MAIN-2', null, { state: 'waiting', asks: true, since: ago(30_000) })
    expect(rowHidden(words, entry, NOW, 1)).toBe('needs input')
  })

  it.each([
    ['permission', 'awaiting permission'],
    ['question', 'awaiting an answer'],
    ['quota', 'awaiting quota confirmation'],
    ['unknown', 'needs input · reason unknown'],
  ] as const)(
    'shows the reported %s wait on an item and on an unattached session',
    (reason, label) => {
      const waiting = {
        state: 'waiting' as const,
        asks: true,
        wait_reason: reason,
        since: ago(5 * MINUTE),
      }
      const entries: LiveEntry[] = [
        item('MAIN-2', null, waiting),
        { kind: 'session', session: liveSession('0102', waiting) },
      ]
      for (const entry of entries) {
        expect(rowLine(words, entry, NOW, { lines: 2 }).state).toBe(label)
        expect(rowSentence(words, entry, NOW)).toContain('client notification at')
      }
      const resumed = item('MAIN-2', null, { state: 'working', since: ago(MINUTE) })
      expect(rowLine(words, resumed, NOW, { lines: 2 }).whole).toBe('2 · working · 1\u{A0}min')
    },
  )

  it('says that a row the frame dropped ended its work, since its row draws no state', () => {
    const entry: ItemEntry = {
      goal: 'Structured answers',
      kind: 'item',
      row: {
        ...liveRow('MAIN-5', { state: 'working', since: ago(5 * MINUTE), agents: 2 }),
        fading: true,
      } as ItemEntry['row'],
    }
    expect(rowHidden(words, entry, NOW, 1)).toBe('work ended')
  })

  it('says a closed item nothing, since its meta already names its state', () => {
    const entry = item('MAIN-7', null, { is_terminal: true, state: null, pinned: true })
    expect(rowHidden(words, entry, NOW, 1)).toBe('')
  })

  it('says an idle pinned item its state, which its row does not draw', () => {
    const entry = item('MAIN-20', null, { pinned: true, state_name: 'Backlog' })
    expect(rowHidden(words, entry, NOW, 1)).toBe('Pinned · no work now · Backlog')
  })

  it('says a one-line session its folder and state, and a two-line one nothing', () => {
    const entry: LiveEntry = {
      kind: 'session',
      session: liveSession('0101', {
        title: 'Compare two exports',
        folder: 'example-project',
        state: 'waiting',
        since: ago(2 * 60 * MINUTE),
      }),
    }
    expect(rowHidden(words, entry, NOW, 1)).toBe('example-project\nno activity seen · 2\u{A0}h')
    expect(rowHidden(words, entry, NOW, 2)).toBe('')
  })

  it('leaves an untitled session’s folder out, since its title is that folder', () => {
    const entry: LiveEntry = {
      kind: 'session',
      session: liveSession('0102', {
        title: null,
        folder: 'example-project',
        state: 'waiting',
        since: ago(2 * 60 * MINUTE),
      }),
    }
    expect(rowHidden(words, entry, NOW, 1)).toBe('no activity seen · 2\u{A0}h')
  })
})

describe('the accessible name of a row', () => {
  it('keeps every fact the row says: its number, title, goal, state, how long and agents', () => {
    const entry = item('MAIN-1', 'Structured answers', {
      state: 'working',
      since: ago(5 * MINUTE),
      agents: 2,
    })
    const name = rowSentence(words, entry, NOW)
    expect(name).toBe(
      'MAIN-1 Work MAIN-1, part of Structured answers: working for 5\u{A0}min, 2 agents',
    )
    // Every fact the row shows or its hint says is in the name, whatever the hint's words are.
    for (const fact of ['Structured answers', '5\u{A0}min', '2 agents', 'Work MAIN-1'])
      expect(name).toContain(fact)
  })

  it('names a session by its title and folder, with its state in a sentence', () => {
    const entry: LiveEntry = {
      kind: 'session',
      session: liveSession('0101', {
        title: 'Compare two exports',
        folder: 'example-project',
        state: 'waiting',
        since: ago(2 * 60 * MINUTE),
      }),
    }
    expect(rowSentence(words, entry, NOW)).toBe(
      'Session “Compare two exports” in example-project: no activity seen for 2\u{A0}h',
    )
  })
})

it.each([
  {
    locale: 'en',
    fold: '4 h+ · 1 needs input · 1 with a completed turn · 1 without detected activity',
    completed: /turn completed 5\s*h\u{A0}ago/u,
  },
  {
    locale: 'ru',
    fold: '4 ч+ · 1 нужно участие · 1 завершил ход · 1 без признаков работы',
    completed: /ход завершён 5\s*ч\u{A0}назад/u,
  },
] as const)(
  'separates input, recorded completion and missing evidence in $locale',
  ({ locale, fold, completed }) => {
    const since = ago(5 * 60 * MINUTE)
    const common = { since, state: 'waiting' as const, long: true }
    const asking: LiveEntry = {
      kind: 'session',
      session: liveSession('ask', { ...common, asks: true }),
    }
    const ended: LiveEntry = { kind: 'session', session: liveSession('end', common) }
    const quiet: LiveEntry = { kind: 'session', session: liveSession('idle', common) }
    const turns = {
      ask: { state: 'waiting' as const, since },
      end: { state: 'waiting' as const, since },
      idle: { state: 'waiting' as const, since: ago(6 * 60 * MINUTE) },
    }
    i18n.global.locale.value = locale
    try {
      expect([asking, ended, quiet].map((entry) => rowStatus(entry, turns))).toEqual([
        'asks',
        'turnComplete',
        'waiting',
      ])
      expect(rowStatus(ended, undefined)).toBe('waiting')
      expect(rowSentence({ ...words, turns }, ended, NOW)).toMatch(completed)
      expect(longFoldLabel(words.t, [asking, ended, quiet], turns)).toBe(fold)
    } finally {
      i18n.global.locale.value = 'en'
    }
  },
)
