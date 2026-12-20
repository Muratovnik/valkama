/**
 * How the Analytics page says a span of agent time and a period, held to the requirement: exactly
 * nothing reads «0 min», more than nothing and under a minute «<1 min», a minute «1 min»,
 * the same in a figure (cards, table, tiles) and on the chart's scale and in its hints, in both
 * languages; a period breaks only after its dash, never inside a date.
 */
import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'
import type { SpendingLine } from '@/pages/analytics/utils/usageFigures.ts'

import { useUsageWords } from '@/widgets/work-item-inspector/utils/useUsageWords.ts'

import { useAccountNamesStore } from '@/shared/stores/accountNamesStore.ts'
import { writtenText } from '@/shared/ui/textRuns.ts'

import { seatValue } from '../fixtures/analytics.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'

const NBSP = '\u{A0}'

const read = () => ({ words: useSpendingWords(), card: useUsageWords() })
const blank = () => null

/** The page's words, and the words a task's card says a span of work in (`useUsageWords`). */
function probeIn(locale: 'en' | 'ru') {
  let probe: ReturnType<typeof read> | undefined
  function setup() {
    probe = read()
    return blank
  }
  mount({ setup }, { global: { plugins: [analyticsI18n(locale)] } })
  if (!probe) throw new Error('no words')
  return probe
}

const wordsIn = (locale: 'en' | 'ru') => probeIn(locale).words

const spent = (seconds: number) => ({ seconds, tokens: null, cost: null, unpriced: 0 })

describe('the client and its launch surface', () => {
  it('distinguishes clients on the same surface, including in pairs and saved filters', () => {
    const words = wordsIn('ru')
    const value = { id: 'client:codex:app', unknown: false }
    expect(words.valueLabel('environment', value)).toBe('Codex · Приложение')
    expect(words.idLabel('environment', 'client:claude:app')).toBe('Claude Code · Приложение')
    expect(
      words.pairLabel('model', { id: 'demo', unknown: false }, { dimension: 'environment', value }),
    ).toBe('demo · Codex · Приложение')
    expect(words.idLabel('environment', 'client:claude:ide@wsl:Ubuntu%2024')).toBe(
      'Claude Code · Редактор · WSL Ubuntu 24',
    )
    expect(words.idLabel('environment', 'client:antigravity:terminal')).toBe(
      'Antigravity · Терминал',
    )
  })

  it('never infers the client from a legacy surface or malformed address', () => {
    const words = wordsIn('en')
    expect(words.idLabel('environment', 'app')).toBe('App')
    expect(words.idLabel('environment', 'cloud')).toBe('cloud')
    expect(words.idLabel('environment', 'client::app')).toBe('Unknown client · App')
    expect(words.idLabel('environment', 'client:codex:')).toBe('Codex · Unknown environment')
    expect(words.idLabel('environment', 'client:custom%3A1:x%')).toBe('custom:1 · x%')
  })
})

describe('a span of agent time', () => {
  for (const [locale, zero, under, minute] of [
    ['en', `0${NBSP}min`, `<1${NBSP}min`, `1${NBSP}min`],
    ['ru', `0${NBSP}мин`, `<1${NBSP}мин`, `1${NBSP}мин`],
  ] as const)
    it(`reads one way as a figure and on the chart's scale (${locale})`, () => {
      const words = wordsIn(locale)
      for (const [seconds, said] of [
        [0, zero],
        [30, under],
        [60, minute],
      ] as const) {
        expect(words.figure('time', spent(seconds)), `${seconds} s`).toBe(said)
        // The chart's scale and hints say a column's hours.
        expect(words.scale('time', seconds / 3600), `${seconds} s`).toBe(said)
      }
    })
})

describe('a span of agent time beside a task’s card', () => {
  // One rule (`spanWords`): the two largest units, each counted whole, never rounded up, so a
  // span under a day never reads «1 дн.». The expectations are counted by hand from that rule.
  it.each([
    [25 * 60, `25${NBSP}мин`],
    [23 * 3600 + 55 * 60, `23${NBSP}ч${NBSP}55${NBSP}мин`],
    [24 * 3600, `1${NBSP}дн.`],
    [27 * 3600, `1${NBSP}дн.${NBSP}3${NBSP}ч`],
  ])('%i s reads %s on the page and on the card alike', (seconds, said) => {
    const { words, card } = probeIn('ru')
    expect(words.figure('time', spent(seconds))).toBe(said)
    expect(card.time(seconds)).toBe(said)
  })
})

describe('a period', () => {
  it('breaks only after its dash, never inside a date', () => {
    const range = wordsIn('ru').period('2026-09-18T00:00:00Z', '2026-10-16T00:00:00Z')
    expect(range).toBe(`18${NBSP}сент.${NBSP}– 15${NBSP}окт.`)
    const english = wordsIn('en').period('2026-11-02T00:00:00Z', '2026-11-09T00:00:00Z')
    expect(english.split(' ')).toHaveLength(2)
    expect(english).toMatch(/–$|– /u)
    expect(english.split(' ')[0]).toMatch(/–$/u)
  })
})

/** Holds the clock at a moment, for what the words say of today. */
function at(moment: string) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(moment))
}

describe('a period shorter than a day', () => {
  // «Today» at 15:59 on 11 November at +03:00, and the same hours of yesterday it is compared with.
  const TODAY = ['2026-11-11T00:00:00+03:00', '2026-11-11T16:00:00+03:00'] as const
  const YESTERDAY = ['2026-11-10T00:00:00+03:00', '2026-11-10T16:00:00+03:00'] as const
  afterEach(() => {
    vi.useRealTimers()
  })

  for (const [locale, today, yesterday] of [
    ['en', `00:00${NBSP}– 15:59`, `Nov${NBSP}10,${NBSP}00:00${NBSP}– 15:59`],
    ['ru', '00:00–15:59', `10${NBSP}нояб.,${NBSP}00:00–15:59`],
  ] as const)
    it(`is named by its clock times today, and by its day too on another (${locale})`, () => {
      at('2026-11-11T15:59:30+03:00')
      const words = wordsIn(locale)
      expect(words.period(...TODAY)).toBe(today)
      expect(words.period(...YESTERDAY)).toBe(yesterday)
    })

  it('takes today at its own offset, not the browser’s day in UTC', () => {
    // Half past midnight at +03:00 is still the evening before in UTC.
    at('2026-11-11T00:30:00+03:00')
    expect(wordsIn('en').period(TODAY[0], '2026-11-11T00:31:00+03:00')).toBe(`00:00${NBSP}– 00:30`)
  })

  it('names both days of an hour across midnight', () => {
    at('2026-11-11T00:30:00+03:00')
    expect(wordsIn('ru').period('2026-11-10T23:30:00+03:00', '2026-11-11T00:30:00+03:00')).toBe(
      `10${NBSP}нояб.,${NBSP}23:30${NBSP}– 11${NBSP}нояб.,${NBSP}00:29`,
    )
  })
})

describe('a day in a sentence', () => {
  // A day said in a sentence: Wednesday, 11 November, at the read's own offset.
  const WEDNESDAY = '2026-11-11T00:00:00+03:00'

  it('is its date first in Russian, so «за» takes no weekday in the nominative', () => {
    expect(wordsIn('ru').fullDay(WEDNESDAY)).toBe('11 ноября, ср')
  })

  it('reads in full in English', () => {
    expect(wordsIn('en').fullDay(WEDNESDAY)).toBe('Wednesday, November 11')
  })

  it('leaves the hints and the table their day in full', () => {
    expect(wordsIn('ru').stepName(WEDNESDAY, 'day').fullLabel).toBe('среда, 11 ноября')
  })

  // Every chart that names its days by `stepName` can say on its axis where a month starts.
  it('gives a day its date with the month and which month that is; an hour none', () => {
    expect(wordsIn('en').stepName(WEDNESDAY, 'day').dated).toEqual({
      label: 'Nov 11',
      month: '2026-11',
    })
    expect(wordsIn('ru').stepName(WEDNESDAY, 'day').dated).toEqual({
      label: '11 нояб.',
      month: '2026-11',
    })
    expect(wordsIn('en').stepName('2026-11-11T14:00:00+03:00', 'hour')).not.toHaveProperty('dated')
  })

  // The bar's newest record of an earlier day: as short as a period names that day's hours.
  it('names a moment of another day by its date with the month and its clock time', () => {
    expect(wordsIn('en').datedClock('2026-11-10T20:05:00+03:00')).toBe('Nov 10, 20:05')
    expect(wordsIn('ru').datedClock('2026-11-10T20:05:00+03:00')).toBe('10 нояб., 20:05')
  })
})

describe('a share of the whole', () => {
  for (const [locale, space] of [
    ['en', ''],
    ['ru', NBSP],
  ] as const)
    it(`says «100 %» for all of it only, and «0 %» for none only (${locale})`, () => {
      const words = wordsIn(locale)
      const said = (ratio: number) => words.share(ratio)
      expect(said(1)).toBe(`100${space}%`)
      // A share just short of the whole must not read «100 %».
      expect(said(0.997)).toBe(`>99${space}%`)
      expect(said(0.995)).toBe(`>99${space}%`)
      expect(said(0.994)).toBe(`99${space}%`)
      expect(said(0.5)).toBe(`50${space}%`)
      expect(said(0.005)).toBe(`1${space}%`)
      expect(said(0.003)).toBe(`<1${space}%`)
      expect(said(0)).toBe(`0${space}%`)
    })
})

/** A session of Claude Code as the read gives one, with the title its client gave it or none. */
const session = (title: string | null) => ({
  id: '1a2b3c4d-0000-4000-8000-000000000001',
  unknown: false,
  family: 'claude',
  opened_in: '',
  opened_host: '',
  title,
})
const account = { id: 'f0f0f0f0-1111-4222-8333-444455556666', unknown: false }
/** An account of that organization, by its id and the time of week its week resets. */
const seat = (tail: string, weeklyReset: string | null, shared = false) => {
  const id = `${account.id}/${tail}`
  return { ...seatValue(id, { weeklyReset, shared }), id }
}
const UUID = 'a1a1a1a1-2222-4333-8444-555566667777'

it.each([
  ['en', 'Implementation run (build)', 'Unknown'],
  ['ru', 'Запуск на реализацию (build)', 'Неизвестно'],
] as const)('explains launch codes in %s', (locale, launch, unknown) => {
  const words = wordsIn(locale)
  expect(words.valueLabel('launch_class', { id: 'build', unknown: false })).toBe(launch)
  expect(words.valueLabel('launch_class', { id: 'custom', unknown: false })).toBe('custom')
  expect(words.valueLabel('effort', { id: null, unknown: true })).toBe(unknown)
})

it('explains the unassigned total separately from unknown, deleted and specific tasks', () => {
  const words = wordsIn('en')
  const empty = { id: null, unknown: false }
  expect(words.valueDetail('work_item', empty)).toBe('Combined total')
  expect(words.valueDetail('work_item', { ...empty, unknown: true })).toBeUndefined()
  expect(words.valueDetail('work_item', { ...empty, id: 'deleted' })).toBeUndefined()
  const task = { ...empty, id: 'id', reference: 'MAIN-8' }
  expect(words.valueDetail('work_item', task)).toBeUndefined()
  expect(words.valueDetail('work_item', null)).toBeUndefined()
  expect(words.valueDetail('project', empty)).toBeUndefined()
  expect(wordsIn('ru').valueDetail('work_item', empty)).toBe('Сумма по выборке')
})

describe('efforts and environments in charts, table labels and filters', () => {
  const efforts = [
    ['none', 'none', 'нет'],
    ['minimal', 'minimal', 'минимальное'],
    ['low', 'low', 'низкое'],
    ['medium', 'medium', 'среднее'],
    ['high', 'high', 'высокое'],
    ['xhigh', 'Very high effort (xhigh)', 'Очень высокое усилие (xhigh)'],
    ['max', 'maximum', 'максимальное'],
    ['persistent', 'persistent', 'постоянное'],
    ['ultracode', 'UltraCode', 'UltraCode'],
    ['new-level', 'new-level', 'new-level'],
  ] as const
  for (const locale of ['en', 'ru'] as const)
    it(`names every known effort once, keeping unknown ids in ${locale}`, () => {
      const words = wordsIn(locale)
      for (const [id, en, ru] of efforts) {
        const expected = locale === 'en' ? en : ru
        expect(words.valueLabel('effort', { id, unknown: false })).toBe(expected)
        expect(words.idLabel('effort', id)).toBe(expected)
      }
    })

  it('only names a desktop client or a specific editor with evidence', () => {
    const words = wordsIn('ru')
    expect(words.idLabel('environment', 'app')).toBe('Приложение')
    expect(words.idLabel('environment', 'ide@wsl:Ubuntu')).toBe('Редактор · WSL Ubuntu')
    expect(words.idLabel('environment', 'remote')).toBe('remote')
    const desktop = { id: 'app', family: 'codex', unknown: false }
    expect(words.valueLabel('environment', desktop)).toBe('Codex Desktop')
    const editor = { ...session(null), opened_in: 'ide' }
    expect(words.valueLabel('executor', editor)).toBe('Claude Code · Редактор · 1a2b3c4d')
    expect(words.valueLabel('executor', { ...editor, opened_host: 'vscode' })).toBe(
      'Claude Code · VS Code · 1a2b3c4d',
    )
    expect(
      words.valueDetail('executor', { ...editor, opened_host: 'cursor', title: 'Review' }),
    ).toBe('Claude Code · Cursor · 1a2b3c4d')
  })
})

describe('the name of an executor and an account', () => {
  afterEach(() => {
    localStorage.clear()
    vi.useRealTimers()
    vi.unstubAllEnvs()
  })

  it('names a session by its title and says its client and id start in the hint', () => {
    const words = wordsIn('en')
    expect(words.valueLabel('executor', session('Fix the rail'))).toBe('Fix the rail')
    expect(words.valueDetail('executor', session('Fix the rail'))).toBe('claude · 1a2b3c4d')
  })

  it('names a session with no title as before, with nothing left for the hint', () => {
    const words = wordsIn('en')
    expect(words.valueLabel('executor', session(null))).toBe('claude · 1a2b3c4d')
    expect(words.valueDetail('executor', session(null))).toBeUndefined()
  })

  it('names an organization by the owner’s name for it, and leaves its whole id out of any hint', () => {
    const words = wordsIn('ru')
    expect(words.valueLabel('account', account)).toBe('f0f0f0f0')
    useAccountNamesStore().names = { [account.id]: 'Основной' }
    expect(words.valueLabel('account', account)).toBe('Основной')
    // The whole id is copied from the account's menu in the quota panel, never read in a hint.
    expect(words.valueDetail('account', account)).toBeUndefined()
  })

  it('uses the quota’s older names only until the store answers', () => {
    const words = wordsIn('en')
    const id = seat(UUID, null).id
    const old = { name: 'Desk', organization: 'Lab' }
    expect(words.seatLabel(id, null, old)).toBe('Desk')
    useAccountNamesStore().known = true
    expect(words.seatLabel(id, null, old)).toBe('a1a1a1a1')
    expect(words.seatLabel(`${account.id}/`, null, old)).toBe('f0f0f0f0 · account not known')
  })

  it('names an account by its own name, else its weekly reset’s, else its organization and its UUID’s start', () => {
    const words = wordsIn('en')
    const known = seat(UUID, null)
    expect(words.valueLabel('seat', known)).toBe('a1a1a1a1')
    useAccountNamesStore().names = { [account.id]: 'Lab' }
    expect(words.valueLabel('seat', known)).toBe('Lab · a1a1a1a1')
    // The name its weekly reset was given before its UUID was known carries over to it.
    const reset = seat(UUID, '4T09:00Z')
    useAccountNamesStore().names = {
      [account.id]: 'Lab',
      [`${account.id}/weekly:4T09:00Z`]: 'Desk',
    }
    expect(words.valueLabel('seat', reset)).toBe('Desk')
    useAccountNamesStore().names = {
      [`${account.id}/weekly:4T09:00Z`]: 'Desk',
      [known.id]: 'Own',
    }
    expect(words.valueLabel('seat', reset)).toBe('Own')
    expect(words.valueDetail('seat', reset)).toBeUndefined()
  })

  it.each([
    ['Europe/London', '2026-07-01T22:59Z', '3T23:00Z', 'Thu 00:00', 'чт 00:00'],
    ['Europe/London', '2026-01-07T22:59Z', '3T23:00Z', 'Wed 23:00', 'ср 23:00'],
    ['Europe/London', '2026-03-22T01:31Z', '7T01:30Z', 'Sun 02:30', 'вс 02:30'],
    ['Europe/London', '2026-10-25T00:30Z', '7T01:30Z', 'Sun 01:30', 'вс 01:30'],
    ['Europe/Moscow', '2026-07-01T22:59Z', '7T23:30Z', 'Mon 02:30', 'пн 02:30'],
  ])('localizes the next UTC slot in %s from %s', (zone, now, slot, en, ru) => {
    vi.stubEnv('TZ', zone)
    at(now)
    const known = seat(UUID, slot)
    expect(wordsIn('en').valueLabel('seat', known)).toBe(`a1a1a1a1 · weekly reset ${en}`)
    expect(wordsIn('ru').valueLabel('seat', known)).toBe(`a1a1a1a1 · сброс недели ${ru}`)
  })

  it('tells an account with no name of its own apart by when its week resets, after its UUID’s start', () => {
    at('2026-01-05T00:00:00Z')
    vi.stubEnv('TZ', 'Europe/Berlin')
    // Thursday 09:00 UTC is 10:00 in Berlin in winter.
    const known = seat(UUID, '4T09:00Z')
    expect(wordsIn('en').valueLabel('seat', known)).toBe('a1a1a1a1 · weekly reset Thu 10:00')
    expect(wordsIn('ru').valueLabel('seat', known)).toBe('a1a1a1a1 · сброс недели чт 10:00')
    useAccountNamesStore().names = { [account.id]: 'Lab' }
    expect(wordsIn('en').valueLabel('seat', known)).toBe('Lab · a1a1a1a1 · weekly reset Thu 10:00')
    // A name of its own is the whole label: the reset tells apart only what has none.
    useAccountNamesStore().names = { [known.id]: 'Own' }
    expect(wordsIn('en').valueLabel('seat', known)).toBe('Own')
    useAccountNamesStore().names = {}
    expect(
      wordsIn('en').seatLabel(known.id, '4T09:00Z', { name: 'Answered', organization: null }),
    ).toBe('Answered')
  })

  it('names an account known by its weekly reset by its organization and when its week resets, in local time', () => {
    at('2026-01-05T00:00:00Z')
    vi.stubEnv('TZ', 'Europe/Berlin')
    useAccountNamesStore().names = { [account.id]: 'Lab' }
    const weekly = seat('weekly:4T09:00Z', '4T09:00Z')
    expect(wordsIn('en').valueLabel('seat', weekly)).toBe('Lab · weekly reset Thu 10:00')
    expect(wordsIn('ru').valueLabel('seat', weekly)).toBe('Lab · сброс недели чт 10:00')
    // Past midnight local time its week resets on the next day.
    expect(wordsIn('en').valueLabel('seat', seat('weekly:7T23:30Z', '7T23:30Z'))).toBe(
      'Lab · weekly reset Mon 00:30',
    )
    useAccountNamesStore().names = { [weekly.id]: 'Desk' }
    expect(wordsIn('en').valueLabel('seat', weekly)).toBe('Desk')
  })

  it('names work on no known account by its organization, and says an account may be two', () => {
    const words = wordsIn('en')
    expect(words.valueLabel('seat', seat('', null))).toBe('f0f0f0f0 · account not known')
    expect(words.valueLabel('seat', { id: null, unknown: true })).toBe('Unknown')
    useAccountNamesStore().names = { [`${account.id}/weekly:4T09:00Z`]: 'Desk' }
    expect(words.valueLabel('seat', seat('weekly:4T09:00Z', '4T09:00Z', true))).toBe(
      'Desk · may be two accounts',
    )
  })

  it('says a change of accounts by the accounts that came and those that left, by their names', () => {
    const words = wordsIn('ru')
    const a = seat(UUID, null)
    const b = seat('b7b7b7b7-0000-4000-8000-000000000000', null)
    const c = seat('c3c3c3c3-0000-4000-8000-000000000000', null)
    useAccountNamesStore().names = { [a.id]: 'A', [b.id]: 'B', [c.id]: 'C' }
    // The accounts that came and those that left, as the day figures give them.
    expect(words.accounts([b], [])).toBe('Смена аккаунта: +B')
    expect(words.accounts([], [c])).toBe('Смена аккаунта: −C')
    expect(words.accounts([b], [c])).toBe('Смена аккаунта: +B, −C')
    expect(wordsIn('en').accounts([b], [a])).toBe('Account change: +B, −A')
    // An account with no name of its own is said as everywhere else on the page.
    useAccountNamesStore().names = {}
    expect(wordsIn('en').accounts([b], [])).toBe('Account change: +b7b7b7b7')
  })

  it('names an account the owner left unnamed by the start of its id', () => {
    useAccountNamesStore().names = { other: 'Other' }
    const words = wordsIn('en')
    expect(words.valueLabel('account', account)).toBe('f0f0f0f0')
    expect(words.valueDetail('account', account)).toBeUndefined()
  })
})

describe('the name of a task whose title holds code', () => {
  const coded = {
    id: '00000000-0000-4000-8000-000000000007',
    unknown: false,
    reference: 'MAIN-7',
    title: 'Raise `STORE_SCHEMA_VERSION` to 18',
  }
  const model = { id: 'model-a', unknown: false }
  const line = (second?: SpendingLine['second']): SpendingLine => ({
    folded: 0,
    key: 'one',
    kind: 'category',
    spent: spent(60),
    value: coded,
    ...(second ? { second } : {}),
  })

  it('is written with its backticks, and drawn in runs that set its code as code', () => {
    const words = wordsIn('en')
    expect(words.valueLabel('work_item', coded)).toBe('MAIN-7 Raise `STORE_SCHEMA_VERSION` to 18')
    expect(words.valueRuns('work_item', coded)).toEqual([
      { kind: 'reference', text: 'MAIN-7' },
      { kind: 'text', text: ' ' },
      { kind: 'text', text: 'Raise ' },
      { kind: 'code', text: 'STORE_SCHEMA_VERSION' },
      { kind: 'text', text: ' to 18' },
    ])
  })

  it('keeps a pair whole as written, its end drawn as text, and either side may be the task', () => {
    const words = wordsIn('en')
    const byModel = line({ dimension: 'model', value: model })
    expect(words.lineLabel('work_item', byModel)).toBe(
      'MAIN-7 Raise `STORE_SCHEMA_VERSION` to 18 · model-a',
    )
    expect(writtenText(words.lineRuns('work_item', byModel) ?? [])).toBe(
      'MAIN-7 Raise `STORE_SCHEMA_VERSION` to 18 · model-a',
    )
    const taskSecond = {
      ...byModel,
      value: model,
      second: { dimension: 'work_item', value: coded },
    }
    expect(writtenText(words.lineRuns('model', taskSecond as SpendingLine) ?? [])).toBe(
      'model-a · MAIN-7 Raise `STORE_SCHEMA_VERSION` to 18',
    )
  })

  it('has no runs where its name holds no title: no task, a deleted one, a model, the tail', () => {
    const words = wordsIn('en')
    expect(words.valueRuns('work_item', { id: null, unknown: false })).toBeUndefined()
    expect(words.valueRuns('work_item', { ...coded, reference: null, title: null })).toBeUndefined()
    expect(words.valueRuns('model', model)).toBeUndefined()
    expect(words.lineRuns('work_item', { ...line(), value: null, kind: 'other' })).toBeUndefined()
    expect(words.valueRuns('work_item', { ...coded, title: null })).toEqual([
      { kind: 'reference', text: 'MAIN-7' },
    ])
  })
})
