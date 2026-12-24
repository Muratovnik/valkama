/**
 * Words a person reads are ordered as the interface's language orders them, not by
 * their code units, which put «ё» after «я» and «é» after «z». The list sorted by a
 * column and the labels offered by use, ties by name, read the same words in one order.
 * The expected orders are written out here from the alphabet, not computed.
 */
import { describe, expect, it } from 'vitest'

import { sortedRows } from '@/widgets/work-item-views/utils/listColumns.ts'

import { byCount, byUse } from '@/shared/lib/byUse.ts'

import { boardItem } from './fixtures/board.ts'

const RUSSIAN = ['яблоко', 'ёлка', 'ель']
const LATIN = ['zebra', 'éclair', 'apple']

const titled = (titles: readonly string[]) =>
  titles.map((title, at) => boardItem(at + 1, 'backlog', { title }))

const byTitle = (titles: readonly string[], locale: string, descending = false) =>
  sortedRows(titled(titles), { descending, key: 'title' }, () => '', { locale }).map(
    (item) => item.title,
  )

const byProject = (names: readonly string[], locale: string) =>
  sortedRows(
    names.map((name, at) =>
      boardItem(at + 1, 'backlog', {
        projects: [{ project_id: `p${at}`, display_name: name, source: 'named' }],
      }),
    ),
    { descending: false, key: 'project' },
    () => '',
    { locale },
  ).map((item) => item.projects[0]?.display_name)

describe('the list sorted by a column of words', () => {
  it('orders Russian words with «ё» beside «е», before «я»', () => {
    expect(byTitle(RUSSIAN, 'ru')).toEqual(['ёлка', 'ель', 'яблоко'])
    expect(byTitle(RUSSIAN, 'ru', true)).toEqual(['яблоко', 'ель', 'ёлка'])
    expect(byProject(RUSSIAN, 'ru')).toEqual(['ёлка', 'ель', 'яблоко'])
  })

  it('orders a letter with a diacritic beside its base letter, before «z»', () => {
    expect(byTitle(LATIN, 'en')).toEqual(['apple', 'éclair', 'zebra'])
    expect(byProject(LATIN, 'en')).toEqual(['apple', 'éclair', 'zebra'])
  })
})

describe('the values offered by use', () => {
  it('orders the values of one count as the list does', () => {
    expect(byUse(RUSSIAN, 'ru')).toEqual(['ёлка', 'ель', 'яблоко'])
    expect(byUse(LATIN, 'en')).toEqual(['apple', 'éclair', 'zebra'])
  })

  it("follows the interface's language, not the browser's: each puts its own script first", () => {
    // One of the two differs from whatever language the machine running this has.
    expect(byUse(['apple', 'яблоко'], 'ru')).toEqual(['яблоко', 'apple'])
    expect(byUse(['apple', 'яблоко'], 'en')).toEqual(['apple', 'яблоко'])
  })

  it('still puts the most used first, counted here or by the server', () => {
    const order = ['яблоко', 'ёлка', 'ель']
    expect(byUse(['ель', 'яблоко', 'яблоко', 'ёлка'], 'ru')).toEqual(order)
    expect(byCount(Object.entries({ ель: 1, яблоко: 2, ёлка: 1 }), 'ru')).toEqual(order)
  })
})
