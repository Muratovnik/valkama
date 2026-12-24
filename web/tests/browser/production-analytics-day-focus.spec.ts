/**
 * A day of the week opened from its column by a key, then left by Back, at a desktop's width and a
 * phone's. Each step puts another section in the place of the one that held the focus, which goes
 * to the heading of the section on show (DESIGN.md, «Accessibility»).
 */
import { expect } from '@playwright/test'

import { pageAt, serve } from './analyticsPage.ts'
import { focusedByKey } from './heldWrite.ts'
import { requestedShot } from './keptShots.ts'
import { test } from './test.ts'
import { visibleWorkspace } from './workspacePage.ts'

for (const width of [1280, 390])
  test(`a day opened by a key and left by Back at ${String(width)} takes the focus with it`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await serve(page)
    await page.goto(pageAt({ open: 'section' }))
    const view = visibleWorkspace(page)
    const heading = (name: string) => view.getByRole('heading', { name, exact: true, level: 2 })
    await view
      .getByRole('button', { name: /^Show the tasks of Monday/u })
      .first()
      .focus()
    await page.keyboard.press('Enter')
    await focusedByKey(heading('Task'))
    await page.goBack()
    await expect(heading('Overview')).toBeFocused()
    await requestedShot(page, `day-back-${String(width)}`)
  })
