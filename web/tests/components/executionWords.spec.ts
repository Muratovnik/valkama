/**
 * How the Analytics page names who worked: a session by its conversation, the client and the
 * place it ran in, and an effort. The oracle is one rule for every surface: a session goes by its
 * conversation's name, and an id is said only where nothing else tells two of them apart.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { useSpendingWords } from '@/pages/analytics/composables/useSpendingWords.ts'

import { analyticsI18n } from '../support/analyticsReads.ts'
import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

const blank = () => null

function wordsIn(locale: 'en' | 'ru') {
  let words: ReturnType<typeof useSpendingWords> | undefined
  function setup() {
    words = useSpendingWords()
    return blank
  }
  mount({ setup }, { global: { plugins: [analyticsI18n(locale)] } })
  if (!words) throw new Error('no words')
  return words
}

/** A session of Claude Code as the read gives one, with the title its client gave it or none. */
const session = (title: string | null) => ({
  id: '1a2b3c4d-0000-4000-8000-000000000001',
  unknown: false,
  family: 'claude',
  opened_in: '',
  opened_host: '',
  title,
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
    const editor = { ...session('Review'), opened_in: 'ide' }
    expect(words.valueDetail('executor', editor)).toBe('Claude Code · Редактор')
    expect(words.valueDetail('executor', { ...editor, opened_host: 'vscode' })).toBe(
      'Claude Code · VS Code',
    )
    expect(words.valueDetail('executor', { ...editor, opened_host: 'cursor' })).toBe(
      'Claude Code · Cursor',
    )
  })
})

describe('the name of a session', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('names a session by its title and says where it ran in the hint', () => {
    const words = wordsIn('en')
    expect(words.valueLabel('executor', session('Fix the rail'))).toBe('Fix the rail')
    expect(words.valueDetail('executor', session('Fix the rail'))).toBe('claude')
  })

  it('names a session with no title by its folder and start, by its id only where nothing is known', async () => {
    const words = wordsIn('en')
    const known = { ...session(null), id: '2b3c4d5e-0000-4000-8000-000000000001' }
    const strange = { ...session(null), id: '3c4d5e6f-0000-4000-8000-000000000001' }
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.resolve(sessionNamesAnswer([namedSession(known.id)]))),
    )
    const said = () => [known, strange].map((one) => words.valueLabel('executor', one))
    // While the names are read, the client alone: an id drawn first would turn into the name.
    expect(said()).toEqual(['claude', 'claude'])
    await flushPromises()
    expect(said()).toEqual([
      expect.stringMatching(/^orchard · Jan\s0?5, 2024/u),
      'claude · 3c4d5e6f',
    ])
    expect(words.valueDetail('executor', known)).toBe('claude')
    expect(words.valueDetail('executor', strange)).toBeUndefined()
  })

  it('tells sessions apart by their ids once the read of their names has failed', async () => {
    const words = wordsIn('en')
    const one = { ...session(null), id: '4d5e6f70-0000-4000-8000-000000000001' }
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.reject(new TypeError('offline'))),
    )
    expect(words.valueLabel('executor', one)).toBe('claude')
    await flushPromises()
    expect(words.valueLabel('executor', one)).toBe('claude · 4d5e6f70')
  })
})
