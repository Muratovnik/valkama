/**
 * A dialog floats in a wide window, with a gutter round it, and in a window as narrow as one
 * where a drawer takes the whole width it takes the whole width too, with a smaller inset
 * that its head, body and foot share. The gutter and the dialog's own 24px inset inside it
 * took a phone's column twice over: in the questions waiting for an answer, an option's
 * text had 184px of a 390px window.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { firstOnShow, openRequests } from './inboxPage.ts'
import { spaceScope } from './planningFixtures.ts'
import { asked, crowdedField } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

/** Where a box stands across the window, in whole pixels. */
async function across(box: Locator) {
  const bounds = await box.boundingBox()
  return { left: Math.round(bounds?.x ?? -1), width: Math.round(bounds?.width ?? -1) }
}

/** The left edge of a box's content, inside its padding. */
const contentLeft = (box: Locator) =>
  box.evaluate((node) => {
    const style = getComputedStyle(node)
    return Math.round(
      node.getBoundingClientRect().left +
        Number.parseFloat(style.borderLeftWidth) +
        Number.parseFloat(style.paddingLeft),
    )
  })

/** The left edge inside a box's border, where its own inset is measured from. */
const innerLeft = (box: Locator) =>
  box.evaluate((node) =>
    Math.round(
      node.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(node).borderLeftWidth),
    ),
  )

async function openNewTask(page: Page, width: number) {
  await page.setViewportSize({ width, height: 844 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.getByRole('button', { name: 'New task' }).click()
  const dialog = page.getByRole('dialog', { name: 'New task' })
  await expect(dialog).toHaveCSS('transform', 'none')
  return dialog
}

test('on a phone a dialog takes the whole width, with one inset for its head and body', async ({
  page,
}) => {
  const dialog = await openNewTask(page, 390)
  expect(await across(dialog)).toEqual({ left: 0, width: 390 })
  const frame = dialog.locator('.dialog-frame')
  await expect(frame).toHaveCSS('border-radius', '0px')
  // The title stands over the first line of the body.
  const body = dialog.locator('.dialog-frame-body')
  expect(await contentLeft(body)).toBe((await innerLeft(frame)) + 16)
  const title = await across(dialog.getByRole('heading', { name: 'New task' }))
  expect(title.left).toBe(await contentLeft(body))
})

test('in a wide window a dialog floats in the middle, inset as before', async ({ page }) => {
  const dialog = await openNewTask(page, 1500)
  const { left, width } = await across(dialog)
  expect(width).toBeLessThan(1500)
  expect(left).toBe(Math.round((1500 - width) / 2))
  const frame = dialog.locator('.dialog-frame')
  await expect(frame).toHaveCSS('border-radius', '10px')
  expect(await contentLeft(dialog.locator('.dialog-frame-body'))).toBe(
    (await innerLeft(frame)) + 24,
  )
})

test('on a phone the questions take the whole width, and what an option says has most of it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  const { drawer } = await openQuestion(page, [asked({ fields: [crowdedField] })])
  await page.keyboard.press('Escape')
  await expect(drawer).toHaveCount(0)
  const section = await firstOnShow(await openRequests(page))
  expect(await across(section)).toEqual({ left: 0, width: 390 })
  const text = await across(section.locator('.request-option-line').first())
  expect(text.width).toBeGreaterThanOrEqual(260)
})

test('on a phone the finder takes the width too, and still stands just under the top', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await installBackend(page)
  await page.goto(serializePlatformRoute({ module_id: 'planning', scope: spaceScope }))
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Tasks and actions', exact: true })
  // Where it rests, once it has stepped up from just below.
  await expect(dialog).toHaveCSS('transform', 'none')
  expect(await across(dialog)).toEqual({ left: 0, width: 390 })
  const bounds = await dialog.boundingBox()
  expect(Math.round(bounds?.y ?? -1)).toBe(4)
})

test('in a narrow window two fields side by side keep their inputs level, whatever their hints', async ({
  page,
}) => {
  // The project and the labels share a row at every width, each named above its input.
  const dialog = await openNewTask(page, 560)
  const project = await dialog.getByRole('combobox', { name: 'Project' }).boundingBox()
  const labels = await dialog.locator('.combo-box').first().boundingBox()
  expect(project?.x ?? 0).toBeLessThan(labels?.x ?? 0)
  expect(Math.round(project?.y ?? -1)).toBe(Math.round(labels?.y ?? -2))
})
