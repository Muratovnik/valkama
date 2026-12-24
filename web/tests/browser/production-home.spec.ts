/**
 * The home page in the real app (DESIGN.md, the home page): what waits for the owner, what was
 * opened last, every space and the latest events, each block read on its own.
 *
 * What each block says of what it was given is `tests/components/homePage.spec.ts`'s. Here stands
 * what only the app shows: the reads behind the blocks, one of which failing or waiting leaves the
 * others as they are; a card and a row as links the browser follows, in this tab and in another;
 * the way there and back by the keyboard; and the page at a phone's widths.
 */
import { expect } from '@playwright/test'
import type { Page, Route } from '@playwright/test'

import type { ActivityEvent } from '@/shared/api/activityApi.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import { messages } from '@/shared/i18n/index.ts'

import { ended, outcomeRow } from '../support/outcomes.ts'
import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { holdBack } from './heldWrite.ts'
import { requestsSection } from './inboxPage.ts'
import {
  dataScopeId,
  globalScope,
  now,
  planningReadyFor,
  shellSpaceFor,
  spaceRef,
  workItem,
} from './planningFixtures.ts'
import { asked, installQuestions, routeField } from './questionBackend.ts'
import { test } from './test.ts'
import { expectBoardOf, visibleCard } from './workspacePage.ts'

const HOME = serializePlatformRoute({ module_id: 'planning', scope: globalScope })
const PHONE = { width: 390, height: 844 }

type Lang = 'en' | 'ru'
const block = (page: Page, name: 'events' | 'recent' | 'spaces' | 'waiting', lang: Lang = 'en') =>
  page
    .locator('[data-scroll-owner="home"]')
    .getByRole('region', { name: messages[lang].home[name], exact: true })
const card = (page: Page, key: string) => page.locator(`[data-space="${key}"]`)

const DONE = outcomeRow(workItem.reference, { title: workItem.title, at: now })

/** One question waiting, one event, and the backend's spaces with an empty second one. */
async function serve(page: Page) {
  await installBackend(page, { includeEmptySpace: true, outcomes: [DONE] })
  await installQuestions(page, [asked({ fields: [routeField] })])
}

/** The reads behind the blocks, by the block that shows what each brings. */
const READS = {
  waiting: '**/api/modules/planning/requests?*',
  spaces: '**/api/platform/planning?*',
  events: '**/api/planning/outcomes?*',
} as const
const BLOCKS = ['waiting', 'spaces', 'events'] as const

/** One row of each block that a read brings: its question, its cards and its event. */
async function expectRead(page: Page, name: (typeof BLOCKS)[number]) {
  const links = block(page, name).getByRole('link')
  await expect(links, `what «${name}» holds`).toHaveCount(name === 'spaces' ? 2 : 1)
}

test('stands in four blocks, the waiting first, under one name in the panel, the tab and the page', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await serve(page)
  await page.goto(HOME)
  for (const name of BLOCKS) await expectRead(page, name)
  const headings = page.locator('[data-scroll-owner="home"]').getByRole('heading', { level: 2 })
  await expect(headings).toHaveText([
    'Waiting for you',
    'Opened recently',
    'Spaces',
    'Latest events',
  ])
  await expect(block(page, 'recent')).toContainText('Tasks and conversations you open will be here')
  await expect(page.locator('[data-navigation] nav [aria-current="page"]')).toHaveText('Home')
  await expect(page.getByRole('main', { name: 'Home', exact: true })).toBeVisible()
  await expect(
    page.getByRole('tablist', { name: 'Open tabs' }).getByRole('tab', { selected: true }),
  ).toHaveAccessibleName(/^Home\b/u)
  await page.screenshot(shot(info, 'home-1280.png'))
})

test('a card is a link: a press opens the board here, and the browser opens it in another tab', async ({
  context,
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await serve(page)
  await page.goto(HOME)
  const main = card(page, 'MAIN')
  const link = main.getByRole('link')
  const board = serializePlatformRoute({
    module_id: 'planning',
    scope: { kind: 'space', space_ref: spaceRef },
  })
  await expect(link).toHaveAttribute('href', board)
  await expect(main.getByRole('button')).toHaveAccessibleName('Configure space MAIN')
  const box = await main.boundingBox()
  // Anywhere on the card is the link, its far corner too.
  const corner = { x: (box?.width ?? 0) - 6, y: (box?.height ?? 0) - 6 }
  const opened = context.waitForEvent('page')
  await main.click({ button: 'middle', position: corner })
  const other = await opened
  expect(new URL(other.url()).pathname).toBe(board)
  await other.close()
  await expect(page).toHaveURL(HOME)
  await main.click({ position: corner })
  await expect(page).toHaveURL((url) => url.pathname === board)
  await expectBoardOf(page, 'MAIN')
})

test('the keyboard walks the blocks in their order and opens a card, whose task is then recent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await serve(page)
  await page.goto(HOME)
  for (const name of BLOCKS) await expectRead(page, name)
  const question = block(page, 'waiting').getByRole('link')
  await question.focus()
  await page.keyboard.press('Tab')
  await expect(page.locator('[data-part="new-space"]')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card(page, 'MAIN').getByRole('link')).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(card(page, 'MAIN').locator('[data-part="configure"]')).toBeFocused()
  const event = block(page, 'events').getByRole('link')
  await event.press('Enter')
  await expect(visibleCard(page)).toContainText(workItem.title)
  await page.goBack()
  const recent = block(page, 'recent').getByRole('link')
  await expect(recent).toHaveCount(1)
  await expect(recent).toContainText(`${workItem.title}`)
  await expect(recent).toContainText(workItem.reference)
  await question.press('Enter')
  await expect(requestsSection(page)).toBeVisible()
})

for (const failing of BLOCKS)
  test(`a failed read of «${failing}» is said in its own block, which reads again alone`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await serve(page)
    const state = { broken: true }
    await page.route(READS[failing], (route: Route) =>
      state.broken ? route.fulfill({ status: 503, json: {} }) : route.fallback(),
    )
    await page.goto(HOME)
    const own = block(page, failing)
    await expect(own.getByRole('status')).toContainText(messages.en.home[`${failing}Failed`])
    await expect(own.getByRole('link')).toHaveCount(0)
    for (const other of BLOCKS.filter((name) => name !== failing)) {
      await expectRead(page, other)
      await expect(block(page, other).getByRole('button', { name: 'Retry' })).toHaveCount(0)
    }
    state.broken = false
    await own.getByRole('button', { name: 'Retry' }).click()
    await expectRead(page, failing)
    await expect(own.getByRole('status')).toHaveCount(0)
  })

for (const waiting of BLOCKS)
  test(`a long read of «${waiting}» is outlined in its own block while the others stand`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await serve(page)
    const { held, release } = holdBack()
    await page.route(READS[waiting], async (route) => {
      await held
      await route.fallback()
    })
    await page.goto(HOME)
    const own = block(page, waiting)
    const busy = '[aria-busy="true"]'
    await expect(own.locator(busy)).toHaveCount(1)
    await expect(own.locator('[data-part="wait-mark"]').first()).toBeVisible()
    for (const other of BLOCKS.filter((name) => name !== waiting)) {
      await expectRead(page, other)
      await expect(block(page, other).locator(busy)).toHaveCount(0)
    }
    release()
    await expectRead(page, waiting)
    await expect(own.locator('[data-part="wait-mark"]')).toHaveCount(0)
  })

const SECOND = 'Second example whose name runs on past the one line of a phone'
const ANOTHER = { ...spaceRef, space_key: 'NEXT' }
/** What a row of either list says of the work numbered `n`, and when. */
const work = (n: number, daysAgo = 0) => ({
  title: `Read the settings of environment ${n} once`,
  goal_or_stage: false,
  at: new Date(Date.parse(now) - (daysAgo * 1440 + n * 7) * 60_000).toISOString(),
})
const keyOf = (n: number) => `${n % 3 ? 'MAIN' : 'NEXT'}-${n}`
/** Three days of six goals and tasks each: a day more than the block opens on, a row more a day. */
const ENDED = Array.from({ length: 18 }, (_, at) =>
  outcomeRow(keyOf(at + 1), {
    ...work(at + 1, Math.floor(at / 6)),
    ...(at % 2 ? {} : { came_to: null, goal_or_stage: true, under: ended({ completed: 3 + at }) }),
  }),
)
const COURSE = Array.from({ length: 24 }, (_, at) => {
  const n = at + 1
  const [action, state_category] = (
    [
      ['transitioned', 'active'],
      ['created', 'triage'],
      ['request_created', null],
      ['transitioned', 'completed'],
      ['summarized', null],
    ] as const
  )[at % 5]
  return {
    ...work(n),
    event_id: 200 - n,
    reference: keyOf(n),
    action,
    state_category,
    author: 'operator',
  } satisfies ActivityEvent
})

for (const [lang, width] of [
  ['en', 1440],
  ['ru', 1440],
  ['ru', 390],
] as const)
  test.describe(`the latest events in ${lang} at ${width}px`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US', timezoneId: 'UTC' })

    test('narrow to a space, tell how the work goes and keep both after a reload', async ({
      page,
    }, info) => {
      const words = messages[lang].home
      await page.setViewportSize({ width, height: 900 })
      await page.clock.setFixedTime(now)
      await installBackend(page, {
        contextSpaces: [
          { ...shellSpaceFor(spaceRef), name: 'Example' },
          { ...shellSpaceFor(ANOTHER), name: SECOND },
        ],
        course: COURSE,
        outcomes: ENDED,
      })
      await page.goto(HOME)
      const own = block(page, 'events', lang)
      const rows = own.getByRole('listitem')
      const days = own.locator('[data-part="day"]').getByRole('heading')
      await expect(days).toHaveText([words.today, words.yesterday])
      await expect(rows).toHaveCount(10)
      await own.locator('[data-part="whole-day"]').first().click()
      await expect(rows).toHaveCount(11)
      await own.locator('[data-part="more-events"]').click()
      await expect(days).toHaveCount(3)
      await expect(rows).toHaveCount(16)
      await own.scrollIntoViewIfNeeded()
      await page.screenshot(shot(info, `events-outcomes-${lang}-${width}.png`))
      await own.getByRole('radio', { name: words.eventsKind.course }).click()
      await expect(rows).toHaveCount(7)
      await expect(rows.nth(1)).toContainText(`${words.event.created} · MAIN-2 · Example`)
      await own.getByRole('button', { name: words.eventsMore }).click()
      await expect(rows).toHaveCount(24)
      await expect(rows.nth(7).getByRole('link')).toBeFocused()
      await own.getByRole('combobox', { name: words.eventsSpace }).click()
      await page.getByRole('option', { name: SECOND }).click()
      await expect(rows).toHaveCount(7)
      await expect(own).not.toContainText('MAIN-')
      expect(
        await page
          .locator('[data-scroll-owner="home"]')
          .evaluate((owner) => owner.scrollWidth - owner.clientWidth),
      ).toBeLessThanOrEqual(0)
      await own.scrollIntoViewIfNeeded()
      await page.screenshot(shot(info, `events-course-${lang}-${width}.png`))
      await page.reload()
      await expect(rows).toHaveCount(7)
      await expect(own.getByRole('radio', { name: words.eventsKind.course })).toBeChecked()
      await expect(rows.first()).toContainText('NEXT-3')
    })
  })

test('an address of a space that is not here says so over the spaces there are', async ({
  page,
}) => {
  await serve(page)
  await page.goto(
    serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: { data_scope_id: dataScopeId, space_key: 'GONE' } },
    }),
  )
  const said = page.locator('[data-scroll-owner="home"]').getByText(/GONE/u)
  await expect(said.first()).toBeVisible()
  await expectRead(page, 'spaces')
})

for (const lang of ['en', 'ru'] as const)
  test.describe(`on a phone in ${lang}`, () => {
    test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US', hasTouch: true })

    test('long names stay whole, every target takes a finger and nothing runs sideways', async ({
      page,
    }, info) => {
      const LONG = 'Example space whose name runs on past one line of a phone and past the second'
      const WORD = `${'example-'.repeat(8)}one-word-name`
      const names = { MAIN: LONG, WORD, LAST: 'Example' }
      const refs = Object.entries(names).map(([space_key, name]) => ({
        name,
        ref: { ...spaceRef, space_key },
      }))
      await page.setViewportSize(PHONE)
      await installBackend(page, {
        contextSpaces: refs.map(({ name, ref }) => ({ ...shellSpaceFor(ref), name })),
        outcomes: [{ ...DONE, title: `${LONG}, ${LONG}` }],
      })
      await installQuestions(page, [asked({ fields: [routeField], title: `${LONG}, ${LONG}` })])
      await page.route('**/api/platform/planning?*', (route) =>
        route.fulfill({
          json: {
            interface_version: 'valkama-planning',
            scope: globalScope,
            state: {
              interface_version: 'valkama-ui-state',
              status: 'ready',
              payload: {
                planning_spaces: [],
                spaces: refs.flatMap(({ name, ref }) =>
                  planningReadyFor(ref).spaces.map((space) => ({
                    ...space,
                    space_ref: ref,
                    title: name,
                  })),
                ),
              },
            },
          },
        }),
      )
      await page.goto(HOME)
      const cards = block(page, 'spaces', lang).getByRole('link')
      await expect(cards).toHaveCount(3)
      await expect(block(page, 'events', lang).getByRole('link')).toHaveCount(1)
      await expect(block(page, 'waiting', lang).getByRole('link')).toHaveCount(1)
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 })
        const measured = await page.locator('[data-scroll-owner="home"]').evaluate((owner) => ({
          sideways: Math.max(
            owner.scrollWidth - owner.clientWidth,
            document.documentElement.scrollWidth - innerWidth,
          ),
          names: [...owner.querySelectorAll('[data-part="open-space"]')].map((name) => {
            const card = name.closest('[data-space]')?.getBoundingClientRect()
            const words = document.createRange()
            words.selectNodeContents(name)
            const box = words.getBoundingClientRect()
            return Boolean(
              card && box.left >= card.left && box.right <= card.right && box.bottom <= card.bottom,
            )
          }),
          targets: [...owner.querySelectorAll('a')].map((link) =>
            Math.round((link.closest('[data-space]') ?? link).getBoundingClientRect().height),
          ),
          tops: [...owner.querySelectorAll('section h2')].map(
            (heading) => heading.getBoundingClientRect().top,
          ),
        }))
        const seen = `${width}: ${JSON.stringify(measured)}`
        expect(measured.sideways, seen).toBeLessThanOrEqual(0)
        expect(measured.names, seen).toEqual([true, true, true])
        expect(measured.targets, seen).toHaveLength(5)
        expect(Math.min(...measured.targets), seen).toBeGreaterThanOrEqual(44)
        // One under another, in the order they are read.
        expect(measured.tops, seen).toHaveLength(4)
        expect(measured.tops, seen).toEqual([...measured.tops].sort((a, b) => a - b))
        await page.screenshot(shot(info, `home-${lang}-${width}.png`))
      }
    })
  })
