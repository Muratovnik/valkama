import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { shot } from './boardPage.ts'
import { installDocuments, LINK, linkIn } from './documentBackend.ts'
import { openCard } from './editorPage.ts'
import {
  dataScopeId,
  planningReadModel,
  planningSpace,
  shellSpaceFor,
  spaceRef,
  workItem,
  workItemRef,
} from './planningFixtures.ts'
import { test } from './test.ts'
import { root } from './threadFixtures.ts'

/**
 * A task made from a passage selected in a description, a comment or a plan: the ordinary
 * new-task dialog comes up filled in from it, Create alone writes, and the task goes out linked
 * to what the passage was found in.
 */

const FIRST = 'Keep the two exports apart until June.'
const SECOND = 'Then join them under one name.'
const REMARK = 'The export leaves out step claims.'
const PASSAGE = 'The block an anchor lands on, far enough down that landing on it has to scroll.'
const DEMO = { project_id: 'demo', display_name: 'Demo' }

const planTask = {
  work_item_id: workItem.work_item_id,
  planning_space_id: planningSpace.planning_space_id,
  reference: workItemRef.reference,
  title: workItem.title,
  state: { key: 'dev', name: 'Doing', category: 'active' },
  claim_ref: '',
  source: LINK,
}

/** The space binds the project whose plan the card links to, beside its own default. */
async function bindPlanProject(page: Page) {
  const own = shellSpaceFor(spaceRef)
  const held = { ...planningSpace, projects: [...planningSpace.projects] }
  held.projects.push({ ...DEMO, root: 'C:/demo', default: false })
  await page.route('**/api/planning?*', (route) =>
    route.fulfill({ json: { ...planningReadModel, planning_space: held } }),
  )
  await page.route('**/api/platform/context*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-context',
        scope: { kind: 'global' },
        state: {
          interface_version: 'valkama-ui-state',
          status: 'ready',
          payload: {
            primary: { data_scope_id: dataScopeId, is_writable: true },
            spaces: [{ ...own, projects: [...own.projects, DEMO] }],
            ui_prefs: null,
          },
        },
      },
    }),
  )
}

const EN = { card: 'Selected text', form: 'New task' }
const RU = { card: 'Выделенный текст', form: 'Новая задача' }

async function open(page: Page, width: number, leading: object[] = [], names = EN) {
  await page.setViewportSize({ width, height: 900 })
  const sent: Record<string, unknown>[] = []
  const opened = await openCard(page, async () => {
    await installDocuments(page)
    await bindPlanProject(page)
    await page.route('**/api/planning/search?*', (route) => {
      const asked = new URL(route.request().url()).searchParams
      return asked.get('exact') === 'true' && asked.get('open') === 'true'
        ? route.fulfill({
            json: { interface_version: 'valkama-planning-api', work_items: leading },
          })
        : route.fulfill({ status: 400, json: { error: { code: 'invalid_request' } } })
    })
    await page.route('**/api/planning/work-items', (route) => {
      sent.push(route.request().postDataJSON() as Record<string, unknown>)
      return route.fulfill({
        json: {
          ...workItem,
          reference: 'MAIN-300',
          number: 300,
          title: sent.at(-1)?.title,
          ...(sent.at(-1)?.links ? { applied: { links: 1 } } : {}),
        },
      })
    })
  })
  const { item } = opened.backend
  item.description = `${FIRST}\n\n${SECOND}\n\nThe plan is [here](${LINK}).`
  item.comments.push(root(1, REMARK))
  await page.reload()
  await expect(opened.drawer).toHaveCSS('transform', 'none')
  return {
    ...opened,
    sent,
    bar: page.getByRole('toolbar', { name: names.card }),
    form: page.getByRole('dialog', { name: names.form, exact: true }),
  }
}

/** A selection from the start of one paragraph to the end of another. */
async function select(from: Locator, to = from) {
  await from.scrollIntoViewIfNeeded()
  const end = await to.elementHandle()
  await from.evaluate((start, last) => {
    const range = document.createRange()
    range.setStart(start, 0)
    if (last) range.setEnd(last, last.childNodes.length)
    const selection = document.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, end)
}

const fields = (form: Locator) => ({
  title: form.getByRole('textbox', { name: 'Title', exact: true }),
  description: form.getByRole('textbox', { name: 'Description', exact: true }),
})
const focused = (page: Page) => page.evaluate(() => document.activeElement?.tagName)

for (const width of [1440, 390]) {
  test(`at ${width}px two paragraphs of a description become a task linked to it, and Cancel writes nothing`, async ({
    page,
  }, info) => {
    const { bar, drawer, form, sent } = await open(page, width)
    const first = drawer.getByText(FIRST, { exact: true })
    const second = drawer.getByText(SECOND, { exact: true })
    await select(first, second)
    const create = bar.getByRole('button', { name: 'Create a task' })
    await expect(create).toBeVisible()
    await expect(bar.getByRole('button')).toHaveCount(3)
    const box = await bar.boundingBox()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? width)).toBeLessThanOrEqual(width)
    await page.screenshot(shot(info, `task-bar-${width}.png`))

    await create.click()
    const { description, title } = fields(form)
    await expect(title).toHaveValue('Keep the two exports apart until June')
    await expect(title).toBeFocused()
    await expect(description).toHaveValue(
      /^> Keep the two exports apart until June\.\n>\n> Then join them under one name\.\n>\n> \[Description of MAIN-264\]\(\/open\/MAIN-264#description:~:text=.*\)\n\n$/u,
    )
    await expect(form.getByText('It will be linked as discovered from MAIN-264.')).toBeVisible()
    await page.screenshot(shot(info, `task-form-${width}.png`))
    await title.fill('Not wanted')
    await form.locator('.composer-actions').getByRole('button', { name: 'Cancel' }).click()
    await form.getByRole('button', { name: 'Discard', exact: true }).click()
    await expect(form).toBeHidden()
    await expect.poll(() => focused(page)).not.toBe('BODY')
    expect(sent).toEqual([])

    await select(first, second)
    await create.click()
    await expect(title).toHaveValue('Keep the two exports apart until June')
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(form).toBeHidden()
    await expect(page.getByText('Created MAIN-300.').first()).toBeVisible()
    await expect(drawer.getByText(FIRST, { exact: true })).toBeVisible()
    await expect.poll(() => focused(page)).not.toBe('BODY')
    await page.screenshot(shot(info, `task-created-${width}.png`))
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      space: planningSpace.planning_space_id,
      title: 'Keep the two exports apart until June',
      links: [{ kind: 'discovered-from', other: 'MAIN-264' }],
    })
    expect(sent[0]).not.toHaveProperty('source')
  })

  test(`at ${width}px a passage of a plan becomes a task found in the one that works on its section`, async ({
    page,
  }, info) => {
    const { bar, drawer, form, sent } = await open(page, width, [planTask])
    await linkIn(drawer, LINK).click()
    const passage = page.getByText(PASSAGE, { exact: true })
    await expect(passage).toBeInViewport()
    await select(passage)
    await expect(bar.getByRole('button')).toHaveCount(3)
    const box = await bar.boundingBox()
    expect((box?.x ?? 0) + (box?.width ?? width)).toBeLessThanOrEqual(width)
    await page.screenshot(shot(info, `task-plan-bar-${width}.png`))
    await bar.getByRole('button', { name: 'Create a task' }).click()
    await expect(form.getByText('It will be linked as discovered from MAIN-264.')).toBeVisible()
    await expect(form.getByRole('combobox', { name: 'Project' })).toContainText('Demo')
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    await expect(form).toBeHidden()
    await expect(passage).toBeVisible()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      links: [{ kind: 'discovered-from', other: 'MAIN-264' }],
      projects: ['demo'],
    })
    expect(sent[0]).not.toHaveProperty('source')
    expect(String(sent[0].description)).toContain(`](${LINK}:~:text=`)
  })
}

test('a section nobody works on says so and gives the task the section alone', async ({
  page,
}, info) => {
  const { bar, drawer, form, sent } = await open(page, 1440)
  await linkIn(drawer, LINK).click()
  await select(page.getByText(PASSAGE, { exact: true }))
  await bar.getByRole('button', { name: 'Create a task' }).click()
  await expect(form.getByText(/No open task works on this section/u)).toBeVisible()
  await page.screenshot(shot(info, 'task-nobody-1440.png'))
  await form.getByRole('button', { name: 'Create', exact: true }).click()
  await expect(form).toBeHidden()
  expect(sent[0]).toMatchObject({ projects: ['demo'], source: LINK })
  expect(sent[0]).not.toHaveProperty('links')
})

test('from the keyboard a comment becomes a task, and each passage keeps a draft of its own', async ({
  page,
}) => {
  const { bar, drawer, form, sent } = await open(page, 1440)
  const remark = drawer.getByText(REMARK, { exact: true })
  const create = bar.getByRole('button', { name: 'Create a task' })
  const { description, title } = fields(form)
  await select(remark)
  await expect(bar).toBeVisible()
  await page.keyboard.press('Tab')
  await expect(bar.getByRole('button', { name: 'Reply' })).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(create).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(title).toBeFocused()
  await expect(description).toHaveValue(/\(\/open\/MAIN-264#comment-1:~:text=/u)
  await title.fill('Export step claims')
  await page.keyboard.press('Escape')
  await expect(form).toBeHidden()
  await expect(drawer).toBeVisible()
  await expect.poll(() => focused(page)).not.toBe('BODY')

  await select(drawer.getByText(FIRST, { exact: true }))
  await create.click()
  await expect(title).toHaveValue('Keep the two exports apart until June')
  await page.keyboard.press('Escape')
  await select(remark)
  await create.click()
  await expect(title).toHaveValue('Export step claims')
  await title.press('Enter')
  await expect(form).toBeHidden()
  expect(sent).toHaveLength(1)
  expect(sent[0]).toMatchObject({ title: 'Export step claims' })
})

test.describe('under a finger, in the language with the longest words', () => {
  test.use({ hasTouch: true, locale: 'ru-RU' })

  test('at 390px the three actions stand whole inside the window, each a target of 44px', async ({
    page,
  }, info) => {
    const { bar, drawer, form } = await open(page, 390, [planTask], RU)
    await drawer.getByRole('link', { name: /docs\/plan\.md/u }).tap()
    await select(page.getByText(PASSAGE, { exact: true }))
    const actions = bar.getByRole('button')
    await expect(actions).toHaveText(['Оставить замечание', 'Создать задачу', 'Копировать ссылку'])
    const box = await bar.boundingBox()
    expect(box?.x).toBeGreaterThanOrEqual(0)
    expect((box?.x ?? 0) + (box?.width ?? 391)).toBeLessThanOrEqual(390)
    await page.screenshot(shot(info, 'task-plan-bar-ru-390.png'))
    const missed = await actions.evaluateAll((buttons) =>
      buttons.flatMap((button) => {
        const { height, left, top, width } = button.getBoundingClientRect()
        const cut = button.scrollWidth > button.clientWidth || button.getClientRects().length > 1
        const lines = Math.round(height / Number.parseFloat(getComputedStyle(button).lineHeight))
        const points = [-21.5, 21.5].map((from) => top + height / 2 + from)
        const reached = points.every((y) =>
          button.contains(document.elementFromPoint(left + width / 2, y)),
        )
        return reached && !cut && lines < 3 ? [] : [`${button.textContent} ${height} ${lines}`]
      }),
    )
    expect(missed).toEqual([])
    await actions.nth(1).tap()
    await expect(form.getByText('Появится связь «Обнаружено из MAIN-264».')).toBeVisible()
    await page.screenshot(shot(info, 'task-form-ru-390.png'))
  })
})
