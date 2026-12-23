/**
 * The closed cards whose code is not on the main branch: their number on the Volumes page, read
 * apart from the page's own read, and the list it opens. The rule is the owner's: one more number
 * beside «Commits on no card», whose press lists each card, its commits and the branch they are on.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'

import { unlandedAnswer, unlandedCommit, unlandedItem } from '../support/unlandedDouble.ts'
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
    expect(number(page, 'unlanded').text()).toBe('Closed, code not merged2')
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
    expect(number(page, 'unlanded').text()).toBe('Закрыты, код не слит0')
    await openList(page)
    expect(list(page).text()).toContain('Весь сверенный код слит')
    expect(list(page).get('[data-reason="gone"]').text()).toBe(
      '5 карточек: их коммитов больше нет в репозитории.',
    )
    expect(list(page).find('[data-unlanded]').exists()).toBe(false)
  })

  it('takes a card off the list when the page is refreshed after its code is merged', async () => {
    const { page } = pageWith([WORK, unlandedAnswer([WORK.items[1]])])
    await flushPromises()
    await page.get('.volumes-refresh').trigger('click')
    await flushPromises()
    expect(number(page, 'unlanded').get('[data-part="figure"]').text()).toBe('1')
  })
})
