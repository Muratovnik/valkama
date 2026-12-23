/**
 * The head of a card as labelled rows, in the built application, in the registry's order
 * (`FACET_ORDER`): the priority, the state, the labels, who is on it with the action about
 * them, and the parent, each named with its value on the name's line. On a wide card the names
 * stand in one column and people under a rule; on a narrow one the named facts follow one another
 * along the line. The facts stood as one run of chips the owner read as tags, work, status,
 * priority and the next task mixed together.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { boardRoute } from './boardPage.ts'
import { bottomOf, box } from './cardHeadPage.ts'
import { tokenInk } from './contrast.ts'
import { finishedCard, heldCard, openPlanFor, shortHolderCard } from './openSessionFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { blockedWorkItem, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { asked, installQuestions } from './questionBackend.ts'
import { heldBy } from './served/cards.ts'
import { test } from './test.ts'
import { visibleCard } from './workspacePage.ts'
import { placeCardRight } from './workspacePlacement.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

const ROW_GAP = 8
/** A rule with one row gap on either side separates properties from people. */
const GROUP_GAP = 2 * ROW_GAP + 1
/** The height of a compact control, which every fact of a row stands at. */
const ROW_HEIGHT = 36
const WIDE = 1280
const PHONE = 390
/** Between the five facts, the holder's after the labels: a phone's run of them has no rule. */
const GAPS = { [WIDE]: [ROW_GAP, ROW_GAP, GROUP_GAP, ROW_GAP], [PHONE]: [4, 4, 4, 4] }
const BLOCKED_ROWS = ['Состояние', 'Ответственный', 'Приоритет', 'Метки']

interface Opened {
  asking?: boolean
  closed?: boolean
  goal?: boolean
  locale?: 'en' | 'ru'
  longRead?: boolean
  width?: number
  card?: (read: Record<string, unknown>) => object
}

/** The item in its goal: the card's read says its id, the space's whose reference that is. */
const inGoal = (model: Record<string, unknown>) => ({
  ...model,
  work_items: (model.work_items as { work_item_id: string }[]).map((item) =>
    item.work_item_id === workItem.work_item_id
      ? { ...item, parent_id: blockedWorkItem.work_item_id }
      : item,
  ),
})

const ownCard = (read: Record<string, unknown>) => ({
  ...read,
  claim_ref: 'user',
  claim: null,
  claim_state: 'unconfirmed',
})

async function openHead(page: Page, opened: Opened = {}) {
  const { asking, card, closed, goal, locale = 'ru', longRead, width = WIDE } = opened
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.setViewportSize({ width, height: 900 })
  await installBackend(page, {
    card: (read) => {
      // The base fixture waits on MAIN-265. Only a blocked card puts the reason first.
      const ordinary = { ...read, links: [] }
      const item = card?.(ordinary) ?? ordinary
      return goal ? { ...item, parent_id: blockedWorkItem.work_item_id } : item
    },
    closedWith: closed ? 'It is done.' : undefined,
    longRead,
    openPlan: openPlanFor,
    ...(goal ? { space: inGoal } : {}),
  })
  if (asking) await installQuestions(page, [asked()])
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts .card-row-value')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  return drawer
}

const inkOf = (target: Locator) => target.evaluate((node) => getComputedStyle(node).color)

const middle = (bounds: { height: number; y: number }) => bounds.y + bounds.height / 2

/** Where every value starts: the state's, the first. */
async function valuesEdge(drawer: Locator) {
  const { x } = await box(row(drawer, 'Состояние').value)
  return x
}

/** The row a name leads: its name and its value, which share the block's columns. */
function row(drawer: Locator, name: string) {
  const found = drawer
    .locator('.card-row')
    .filter({ has: drawer.page().locator('.card-row-label', { hasText: name }) })
  return { label: found.locator('.card-row-label'), value: found.locator('.card-row-value') }
}

/** Where the words of a holder's name stand, which a button's inset does not move. */
const wordsOf = (name: Locator) =>
  name.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { left, right, top, bottom } = range.getBoundingClientRect()
    return { left, right, top, bottom, middle: (top + bottom) / 2 }
  })

/** The card with the item it waits on under another title. */
const waitingOn = (card: object, title: string) => ({
  ...card,
  links: workItem.links.map((link) => ({ ...link, title })),
})

async function expectWaitSpacing(drawer: Locator) {
  const reason = await box(drawer.locator('[data-hindrance="link"]'))
  const state = await box(row(drawer, 'Состояние').value)
  const holder = await box(row(drawer, 'Ответственный').value)
  expect(reason.y - state.bottom).toBeCloseTo(8, 0)
  expect(holder.y - reason.bottom).toBeCloseTo(12, 0)
  // Under the state's value where values share an edge, else from the card's own.
  const name = await box(row(drawer, 'Состояние').label)
  const area = await box(drawer)
  expect(reason.x).toBeCloseTo(area.width >= 960 ? state.x : name.x, 0)
  return reason.height
}

test('a wait belongs to the state even when its title wraps beside the board', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('valkama-locale', 'ru'))
  await page.setViewportSize({ width: 1440, height: 900 })
  // One line of the wide card and more than one of the narrow one.
  const title = `${blockedWorkItem.title} for every view`
  await installBackend(page, { card: (read) => waitingOn(shortHolderCard(read), title) })
  await page.goto(boardRoute())
  await page.locator(`li[data-reference="${workItem.reference}"]`).click()
  await placeCardRight(page)
  const drawer = visibleCard(page)
  await expect(drawer.locator('[data-hindrance="link"]')).toContainText(blockedWorkItem.title)
  const oneLine = await expectWaitSpacing(drawer)
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect(page.locator('[data-workspace-side="left"]')).toBeVisible()
  await expect.poll(() => box(drawer).then((area) => area.width)).toBeLessThan(450)
  expect(await expectWaitSpacing(drawer)).toBeGreaterThan(oneLine)
  await expect(drawer.getByText(workItem.description, { exact: true })).toBeInViewport()
  await expectNoSilentClipping(page, 'a wrapped wait beside the board')
  await page.setViewportSize({ width: 1024, height: 420 })
  const description = drawer.getByText(workItem.description, { exact: true })
  await description.scrollIntoViewIfNeeded()
  await expect(description).toBeInViewport()
  await expect(drawer.locator('.card-row-label')).toHaveText(BLOCKED_ROWS)
  await expect(
    page.locator(`[data-board-tile="${workItem.reference}"] [aria-current=true]`),
  ).toBeVisible()
})

for (const width of [WIDE, PHONE] as const) {
  test(`a blocked card leads with the reason and the responsible person at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openHead(page, {
      card: (read) => ({ ...shortHolderCard(read), links: workItem.links }),
      width,
    })
    await expect(drawer.locator('.card-row-label')).toHaveText(BLOCKED_ROWS)
    const reason = drawer.locator('[data-hindrance="link"]')
    await expect(reason).toContainText(`Ждёт ${blockedWorkItem.reference}`)
    await expect(reason).toContainText(blockedWorkItem.title)
    await expect(reason).toBeInViewport({ ratio: 1 })
    await expectWaitSpacing(drawer)
    await expect(row(drawer, 'Ответственный').value).toBeInViewport()
    const priority = await box(row(drawer, 'Приоритет').label)
    expect(await bottomOf(reason)).toBeLessThanOrEqual(priority.y)
    await expectNoSilentClipping(page, `the blocked header at ${width}px`)
  })

  test(`with every fact each row is named, stands at one height and apart, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openHead(page, {
      asking: true,
      card: shortHolderCard,
      goal: true,
      width,
    })
    await expect(drawer.locator('.card-question')).toBeVisible()
    const names = ['Приоритет', 'Состояние', 'Метки', 'Исполнитель', 'Родитель']
    await expect(drawer.locator('.card-row-label')).toHaveText(names)
    await expect(row(drawer, 'Родитель').value).toContainText(blockedWorkItem.reference)
    // The state and the question waiting for its answer share the state's row's line.
    const state = await box(drawer.locator('.card-facts .card-state').first())
    const question = await box(drawer.locator('.card-question'))
    expect(state.height).toBe(ROW_HEIGHT)
    expect(question.height).toBe(ROW_HEIGHT)
    const trigger = drawer.locator('[data-fact="state"]').getByRole('combobox')
    const answer = drawer.locator('[data-fact="state"]').getByRole('button', { name: 'Ответить' })
    await expect(trigger).toHaveCSS('background-clip', 'padding-box')
    await expect(answer).toHaveCSS('background-clip', 'padding-box')
    await expect(trigger).toHaveCSS('border-block-width', '4px')
    await expect(answer).toHaveCSS('border-block-width', '4px')
    expect(middle(question)).toBeCloseTo(middle(state), 0)

    const values = await Promise.all(names.map((name) => box(row(drawer, name).value)))
    const labels = await Promise.all(names.map((name) => box(row(drawer, name).label)))
    for (const [index, value] of values.entries()) {
      expect(value.height, names[index]).toBe(ROW_HEIGHT)
      // Every value starts at one edge, however long its name; on a phone it follows the name.
      const start = new Map([[WIDE, values[0].x]]).get(width) ?? labels[index].right + 7
      expect(Math.abs(value.x - start), names[index]).toBeLessThanOrEqual(1)
    }
    const gaps = values.slice(1).map((value, index) => value.y - values[index].bottom)
    expect(gaps.map((gap) => Math.round(gap))).toEqual(GAPS[width])
    // Each name stands on its value's line, in the quiet ink.
    const quiet = await tokenInk(page, '--color-text-muted')
    for (const name of names) {
      const { label, value } = row(drawer, name)
      const labelWords = await wordsOf(label)
      expect(Math.abs(labelWords.middle - middle(await box(value))), name).toBeLessThanOrEqual(2)
      expect(await inkOf(label)).toBe(quiet)
    }
    await expectNoSilentClipping(page, `the head with every fact at ${width}px`)
  })
}

test('the session link stands on the holder’s row without a takeover beside it', async ({
  page,
}) => {
  const drawer = await openHead(page, { card: shortHolderCard })
  const holder = row(drawer, 'Исполнитель')
  await expect(drawer.locator('.card-action .write-actions')).toHaveCount(0)
  const holderBox = await box(holder.value)
  expect(holderBox.height).toBe(ROW_HEIGHT)
  await drawer.getByRole('button', { name: 'Ещё', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Забрать себе' })).toBeVisible()
  await page.keyboard.press('Escape')

  // The name in the quiet ink, the holder's words on its line in the value's.
  await expect(holder.label).toHaveClass(/card-holder-label/u)
  const name = holder.value.locator('.open-action-name')
  const labelWords = await wordsOf(holder.label)
  const nameWords = await wordsOf(name)
  expect(Math.abs(nameWords.middle - labelWords.middle)).toBeLessThanOrEqual(1.5)
  expect(nameWords.left).toBeCloseTo(await valuesEdge(drawer), 0)
  expect(await inkOf(holder.label)).not.toBe(await inkOf(name))

  // A link and no plate: nothing under its words until the pointer is.
  const link = holder.value.locator('button.open-action')
  await expect(link).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  // The whole holder is what a screen reader hears; the hover says only what a press does.
  await expect(link).toHaveAttribute('aria-description', /claude \(session /u)
  await expect(link).not.toHaveAttribute('data-tooltip', /claude/u)
  // The label is on the screen, so nothing hidden says it again.
  const head = drawer.locator('.card-facts-block')
  await expect(head.locator('.visually-hidden').getByText('Ответственный')).toHaveCount(0)
  expect(await head.ariaSnapshot()).not.toContain('Ответственный')
})

test('with no labels the row holds only the «+», and adds no room under it', async ({ page }) => {
  const drawer = await openHead(page, {
    card: (read) => ({ ...shortHolderCard(read), labels: [] }),
  })
  const labels = row(drawer, 'Метки')
  // The chips this row draws for labels: `production-card-head.spec.ts` counts two.
  await expect(labels.value.locator('.label-chip')).toHaveCount(0)
  await expect(labels.value.getByRole('button', { name: 'Добавить метку' })).toBeVisible()
  // The holder still begins its own group when the labels only offer the add action.
  const holder = await box(row(drawer, 'Исполнитель').value)
  expect(holder.y - (await bottomOf(labels.value))).toBeCloseTo(GROUP_GAP, 0)
})

for (const width of [WIDE, PHONE] as const) {
  test(`with one fact the head keeps its rows and adds no room, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openHead(page, {
      width,
      closed: true,
      card: (read) => ({ ...read, claim: null, claim_ref: '', claim_state: null, labels: [] }),
    })
    // Finished, held by nobody, with nothing to do: a state, a priority and that word. The
    // action this leaves out is there on an item nobody holds, below.
    await expect(drawer.locator('.card-action .write-actions')).toHaveCount(0)
    const holder = row(drawer, 'Ранее отвечал')
    await expect(holder.value).toContainText('Не назначен')
    await expect(drawer.locator('.card-row-label')).toHaveText([
      'Приоритет',
      'Состояние',
      'Метки',
      'Ранее отвечал',
    ])
    const holderBox = await box(holder.value)
    const labelsEnd = await bottomOf(row(drawer, 'Метки').value)
    expect(holderBox.y - labelsEnd).toBeCloseTo(GAPS[width][2], 0)
    expect(holderBox.height).toBe(ROW_HEIGHT)
  })
}

test('with nobody on the item the row keeps its label, its word and its action', async ({
  page,
}) => {
  const drawer = await openHead(page, {
    card: (read) => ({ ...read, claim: null, claim_ref: '', claim_state: null, links: [] }),
  })
  const holder = row(drawer, 'Исполнитель')
  await expect(holder.value).toContainText('Не назначен')
  const action = drawer
    .locator('.card-action .write-actions')
    .getByRole('button', { name: 'Не назначен', exact: true })
  const actionBox = await box(action)
  const holderBox = await box(holder.value)
  expect(middle(actionBox)).toBeCloseTo(middle(holderBox), 0)
  await action.click()
  await expect(page.getByRole('menuitem', { name: 'Взять на себя' })).toBeVisible()
})

for (const locale of ['ru', 'en'] as const) {
  test(`on a closed item the past takes the label's place, in ${locale}`, async ({ page }) => {
    const drawer = await openHead(page, { card: finishedCard, closed: true, locale })
    const label = drawer.locator('.card-holder-label')
    await expect(label).toHaveText(locale === 'ru' ? 'Ранее отвечал' : 'Previously responsible')
    await expect(label).toHaveCSS('font-size', '13px')
    const value = drawer.locator('.card-holder-value')
    await expect(value.locator('button.open-action')).toBeVisible()
    // Said once, with no colon left over from the sentence it was.
    await expect(value).not.toContainText(':')
    await expect(label).not.toContainText(':')
    // As on any finished item: the action stands only on an open one nobody holds.
    await expect(drawer.locator('.card-action .write-actions')).toHaveCount(0)
  })
}

test('a holder nobody can press is the same line, and the stale mark stays beside it', async ({
  page,
}) => {
  const drawer = await openHead(page, {
    card: (read) => ({
      ...read,
      claim_state: 'stale',
      claim: { ...(read.claim as object), state: 'stale' },
    }),
  })
  const holder = row(drawer, 'Исполнитель')
  await expect(holder.value.locator('.card-holder-name')).toHaveText('codex')
  await expect(holder.value.locator('.card-holder-stale')).toBeVisible()
  // The hint is the claim, never the name the line already shows.
  await expect(holder.value.locator('.card-holder-name')).toHaveAttribute(
    'data-tooltip',
    /^Захват: /u,
  )
  await expect(holder.value.locator('.card-holder-name')).not.toHaveAttribute(
    'data-tooltip',
    /codex/u,
  )
  const labelWords = await wordsOf(holder.label)
  const nameWords = await wordsOf(holder.value.locator('.card-holder-name'))
  expect(Math.abs(nameWords.middle - labelWords.middle)).toBeLessThanOrEqual(1.5)
  expect(nameWords.left).toBeCloseTo(await valuesEdge(drawer), 0)
})

for (const width of [WIDE, PHONE]) {
  test(`a claim is a bare action in the text ink, filled only under the pointer, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openHead(page, {
      width,
      card: (read) => ({ ...read, claim: null, claim_ref: '', claim_state: null, links: [] }),
    })
    const action = drawer
      .locator('.card-action')
      .getByRole('button', { name: 'Не назначен', exact: true })
    await expect(action).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await inkOf(action)).toBe(await tokenInk(page, '--color-text'))
    const actionBox = await box(action)
    const owner = await box(row(drawer, 'Исполнитель').value)
    expect(actionBox.x).toBeCloseTo(owner.x, 0)
    expect(actionBox.y).toBeCloseTo(owner.y, 0)
    expect(actionBox.height).toBe(ROW_HEIGHT)
    await action.hover()
    await expect(action).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await inkOf(action)).toBe(await tokenInk(page, '--color-text'))
  })

  test(`a release is a bare action in the quiet ink, at ${width}px`, async ({ page }) => {
    const drawer = await openHead(page, { card: ownCard, width })
    const release = drawer
      .locator('.card-action')
      .getByRole('button', { name: 'Отпустить', exact: true })
    await expect(release).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await inkOf(release)).toBe(await tokenInk(page, '--color-text-muted'))
    const releaseBox = await box(release)
    expect(releaseBox.height).toBe(ROW_HEIGHT)
  })
}

test('on a phone a long holder gives way with an ellipsis and stays whole in its tooltip', async ({
  page,
}) => {
  const drawer = await openHead(page, { card: heldCard, width: PHONE })
  const holder = drawer.locator('.card-holder-value')
  const name = holder.locator('.open-action-name')
  await expect(name).toHaveCSS('text-overflow', 'ellipsis')
  const cut = await name.evaluate((node) => node.scrollWidth > node.clientWidth)
  expect(cut, 'a name wider than the line is cut').toBe(true)
  await expect(holder.locator('button.open-action')).toHaveAttribute(
    'aria-description',
    /a-coordinator-with-a-name-long-enough-to-run-out/u,
  )
  const block = await box(drawer.locator('.card-facts-block'))
  const link = await box(holder.locator('button.open-action'))
  expect(link.right).toBeLessThanOrEqual(block.right)
  await expectNoSilentClipping(page, 'a long holder on a phone')
})

for (const width of [WIDE, PHONE]) {
  test(`the bar takes the action over once the scroller starts to clip its row, at ${width}px`, async ({
    page,
  }) => {
    const drawer = await openHead(page, { card: ownCard, longRead: true, width })
    const body = drawer.locator('.drawer-frame-body')
    const inBar = drawer.locator('.drawer-frame-bar .drawer-frame-action').getByRole('button')
    await expect(inBar).toBeHidden()
    const clips = await drawer.locator('.card-action').evaluate((cell) => {
      const scroller = cell.closest('.drawer-frame-body')
      return (
        cell.getBoundingClientRect().top -
        (scroller?.getBoundingClientRect().top ?? 0) +
        (scroller?.scrollTop ?? 0)
      )
    })
    await body.evaluate((node, at) => node.scrollTo({ top: at }), Math.floor(clips) - 2)
    await expect(drawer.locator('.card-action').getByRole('button')).toBeInViewport({ ratio: 1 })
    await expect(inBar).toBeHidden()
    await body.evaluate((node, at) => node.scrollTo({ top: at }), Math.ceil(clips) + 2)
    await expect(inBar).toBeVisible()
    await expect(inBar).toHaveText('Отпустить')
    // The bar takes the head's action as it is: the same bare, quiet release.
    await expect(inBar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    expect(await inkOf(inBar)).toBe(await tokenInk(page, '--color-text-muted'))
    const release = page.waitForRequest('**/api/planning/work-item/claim')
    await page.route('**/api/planning/work-item/claim', (route) =>
      route.fulfill({ json: heldBy('') }),
    )
    await inBar.click()
    const request = await release
    expect(request.postDataJSON()).toEqual({
      author: 'user',
      id: workItemRef.reference,
      release: true,
    })
  })
}
