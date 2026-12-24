/**
 * The closed cards whose code is not on the main branch: their number on the Volumes page, read
 * apart from the page's own read, and the list it opens. The rule is the owner's: one more number
 * beside «Commits on no card», whose press lists each card, its commits and the branch they are on.
 * The number counts the cards closed in the last thirty days; the older ones stand apart, folded.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'

import {
  stillOpenItem,
  unlandedAnswer,
  unlandedCommit,
  unlandedItem,
} from '../support/unlandedDouble.ts'
import { volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { forgetShell, GLOBAL, json, mountPage, number, PROJECT, SPACE } from './volumesPageHost.ts'
import type { Page } from './volumesPageHost.ts'

const PATH = '/api/planning/commits/unlanded'

const WORK = unlandedAnswer(
  [
    unlandedItem('MAIN-7', 'Fix the parser', [
      unlandedCommit('abcdef0123456789', 'fix: the parser', ['fix-parser', 'all-work'], 9),
      unlandedCommit('1234567890abcdef', ''),
    ]),
    unlandedItem('MAIN-5', 'Move the header', [
      unlandedCommit('fedcba9876543210', 'feat: the header', ['header']),
    ]),
  ],
  [
    { reason: 'gone', items: 3 },
    { reason: 'no_main_branch', items: 1 },
  ],
)

/** The page over a server whose list answers `answers` in turn, the last one again and again. */
function pageWith(
  answers: (UnlandedWork | 'fail' | Promise<Response>)[],
  scope = SPACE,
  locale: 'en' | 'ru' = 'en',
) {
  const asked: string[] = []
  const page = mountPage(
    volumesDouble(() => volumesAnswer({ categories: { ready: 1 } })),
    scope,
    {
      locale,
      other: (url) => {
        if (url.pathname !== PATH) return null
        const answer = answers[Math.min(asked.length, answers.length - 1)]
        asked.push(url.search)
        if (answer === 'fail') return json({ error: { code: 'unavailable', message: 'busy' } }, 503)
        return answer instanceof Promise ? answer : json(answer)
      },
    },
  )
  return { asked, page }
}

const OLDER = '[data-region="unlanded-older"]'
const list = (page: Page) => page.get('[role="dialog"] .volumes-unlanded')
async function openList(page: Page) {
  await number(page, 'unlanded').trigger('click')
  await flushPromises()
}

afterEach(() => {
  forgetShell()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('closed cards whose code is not merged on the Volumes page', () => {
  it('lists each card with its missing commits and their branches', async () => {
    const { page } = pageWith([WORK])
    await flushPromises()
    expect(number(page, 'unlanded').text()).toBe('Closed in 30\u{A0}days, code not merged2')
    expect(number(page, 'unlanded').attributes('aria-expanded')).toBe('false')
    await openList(page)
    expect(number(page, 'unlanded').attributes('aria-expanded')).toBe('true')

    const cards = list(page).findAll('[data-unlanded]')
    expect(cards.map((card) => card.attributes('data-unlanded'))).toEqual(['MAIN-7', 'MAIN-5'])
    const link = cards[0].get('a')
    expect(link.text()).toBe('MAIN-7')
    expect(link.attributes('href')).toBe('/open/MAIN-7')
    expect(cards[0].get('th').text()).toContain('Fix the parser')
    const commits = cards[0].findAll('[data-commit]')
    expect(commits).toHaveLength(2)
    expect(commits[0].text()).toContain('abcdef01')
    expect(commits[0].text()).toContain('fix: the parser')
    expect(commits[0].text()).toContain('Alpha')
    // Nine branches hold it and the answer names two.
    expect(
      commits[0]
        .findAll('td')[1]
        .findAll('span')
        .map((one) => one.text()),
    ).toEqual(['fix-parser', 'all-work', 'and 7 more'])
    expect(commits[1].text()).toContain('no subject')
    expect(commits[1].text()).toContain('on no branch')
    expect(
      list(page)
        .findAll('[data-reason]')
        .map((line) => line.text()),
    ).toEqual([
      '3 cards: their commits are no longer in the repository.',
      '1 card: its repository names no main branch.',
    ])
  })

  it('reads the list by the scope of the page', async () => {
    const asked = [SPACE, PROJECT, GLOBAL].map((scope) => pageWith([WORK], scope).asked)
    await flushPromises()
    expect(asked).toEqual([
      ['?limit=500&space=MAIN'],
      ['?limit=500&space=MAIN&project=alpha'],
      ['?limit=500'],
    ])
  })

  it('shows the page while the commits are still compared, and then the number', async () => {
    let finish!: (answer: Response) => void
    const slow = new Promise<Response>((resolve) => {
      finish = resolve
    })
    const { page } = pageWith([slow])
    await flushPromises()
    expect(number(page, 'ready').text()).toContain('1')
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('…')
    expect(number(page, 'unlanded').attributes('aria-description')).toContain('Comparing commits')
    finish(json(WORK))
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('2')
  })

  it('says «—» after a failed read until the retry answers', async () => {
    const { page } = pageWith(['fail', WORK])
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('—')
    await openList(page)
    expect(list(page).text()).toContain('Could not compare the commits of the closed cards.')
    const retry = list(page)
      .findAll('button')
      .find((button) => button.text() === 'Retry')
    await retry?.trigger('click')
    await flushPromises()
    expect(list(page).findAll('[data-unlanded]')).toHaveLength(2)
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('2')
  })

  it('says that all compared code is merged beside what could not be compared', async () => {
    const { page } = pageWith([unlandedAnswer([], [{ reason: 'gone', items: 5 }])], SPACE, 'ru')
    await flushPromises()
    expect(number(page, 'unlanded').text()).toBe('Закрыты за 30\u{A0}дней, код не слит0')
    await openList(page)
    expect(list(page).text()).toContain('Весь сверенный код слит')
    expect(list(page).get('[data-reason="gone"]').text()).toBe(
      '5 карточек: их коммитов больше нет в репозитории.',
    )
    expect(list(page).find('[data-unlanded]').exists()).toBe(false)
    expect(list(page).find(OLDER).exists()).toBe(false)
  })

  it('counts the recent cards and keeps the older ones in a folded part of their own', async () => {
    const { page } = pageWith([unlandedAnswer(WORK.items, [], 1)])
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('1')
    expect(number(page, 'unlanded').attributes('aria-description')).toContain(
      'Closed in the last 30\u{A0}days',
    )
    await openList(page)
    expect(list(page).text()).toContain('Last 30\u{A0}days: 1 card.')
    const older = list(page).get(OLDER)
    const inOlder = older.findAll('[data-unlanded]').map((card) => card.attributes('data-unlanded'))
    expect(inOlder).toEqual(['MAIN-5'])
    expect(list(page).findAll('[data-unlanded]')).toHaveLength(2)
    const fold = older.get('h3 button')
    expect(fold.text()).toBe('Closed earlier: 1')
    expect(fold.attributes('aria-expanded')).toBe('false')
    await fold.trigger('click')
    expect(fold.attributes('aria-expanded')).toBe('true')
  })

  it('explains a zero over cards that were all closed earlier', async () => {
    const { page } = pageWith([unlandedAnswer(WORK.items, [], 0)], SPACE, 'ru')
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('0')
    await openList(page)
    const empty = list(page).get('[data-region="table-empty"]')
    expect(empty.text()).toContain('За последние 30\u{A0}дней весь сверенный код слит')
    expect(empty.text()).toContain('Карточки, закрытые раньше, — ниже.')
    expect(list(page).get(OLDER).get('h3 button').text()).toBe('Закрыты раньше: 2')
    expect(list(page).get(OLDER).findAll('[data-unlanded]')).toHaveLength(2)
  })

  it('shows the open cards whose code is merged apart, and only when there are any', async () => {
    const open = [stillOpenItem('MAIN-3', 'Read it once', ['0f1e2d3c4b5a6978', 'fix: read once'])]
    const { page } = pageWith([unlandedAnswer(WORK.items, [], 1, open), WORK], SPACE, 'ru')
    await flushPromises()
    const tile = number(page, 'unlanded')
    expect(tile.get('[data-part="figure"]').text()).toBe('1')
    expect(tile.get('[data-part="under"]').text()).toBe('Открыты, код слит: 1')
    await openList(page)
    const part = list(page).get('[data-region="still-open"]')
    expect(part.get('h3').text()).toBe('Открыты, хотя код слит: 1')
    const card = part.get('[data-unlanded="MAIN-3"]')
    expect(card.get('a').attributes('href')).toBe('/open/MAIN-3')
    expect(card.get('th').text()).toContain('не трогали с')
    expect(card.findAll('td').map((cell) => cell.text())).toEqual([
      expect.stringContaining('fix: read once'),
      'main',
    ])

    await page.get('.volumes-refresh').trigger('click')
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="under"]').text()).toBe('')
    expect(list(page).find('[data-region="still-open"]').exists()).toBe(false)
  })

  it('says when one read lists only a part of the older cards', async () => {
    const { page } = pageWith([{ ...unlandedAnswer(WORK.items, [], 1), total: 700 }])
    await flushPromises()
    await openList(page)
    const older = list(page).get(OLDER)
    expect(older.get('h3 button').text()).toBe('Closed earlier: 699')
    expect(older.text()).toContain('The 1 closed last of 699 are shown.')
  })

  it('takes a card off the list when the page is refreshed after its code is merged', async () => {
    const { page } = pageWith([WORK, unlandedAnswer([WORK.items[1]])])
    await flushPromises()
    await page.get('.volumes-refresh').trigger('click')
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('1')
  })
})
