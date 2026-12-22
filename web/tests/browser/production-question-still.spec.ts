/**
 * «Needs my answer» opens without moving what it has drawn: the way through the questions, which
 * has a row of its own in a narrow head, used to come after the tabs and push them down, under a
 * pointer already on its way to a question.
 */
import { expect } from '@playwright/test'

import { asked, openQuestion } from './questionPage.ts'
import { test } from './test.ts'

for (const width of [1280, 390] as const)
  for (const delay of [0, 400])
    test(`the tabs stand still from their first frame as the list and its steps come, at ${width}px with the list’s code ${delay}ms late`, async ({
      page,
    }) => {
      const questions = [1, 2, 3].map((n) =>
        asked({
          request_id: `77777777-7777-4777-8777-77777777777${n}`,
          created_at: `2026-10-24T10:0${n}:00Z`,
        }),
      )
      await page.setViewportSize({ width, height: 844 })
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.route('**/assets/RequestList-*.js', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, delay))
        await route.continue()
      })
      const opened = await openQuestion(page, questions)
      await page.keyboard.press('Escape')
      await expect(opened.drawer).toHaveCount(0)
      const rail = page.getByRole('button', { name: /^Needs my answer/u })
      await expect(rail).toContainText('3')
      await page.evaluate(() => {
        const frames: { question: boolean; steps: boolean; top: number }[] = []
        Object.assign(globalThis, { inboxFrames: frames })
        const record = () => {
          const dialog = document.querySelector('[role="dialog"]')
          const tabs = dialog?.querySelector('[role="tablist"]')
          if (dialog && tabs)
            frames.push({
              // Against the dialog, which opens with a move of its own.
              top: tabs.getBoundingClientRect().top - dialog.getBoundingClientRect().top,
              question: Boolean(dialog.querySelector('[data-request-waiting]')),
              steps: Boolean(dialog.querySelector('.request-navigator-now')),
            })
          requestAnimationFrame(record)
        }
        requestAnimationFrame(record)
      })
      await rail.click()
      const dialog = page.getByRole('dialog', { name: 'Needs my answer', exact: true })
      await expect(dialog.locator('.request-navigator-now')).toHaveText('Question 1 of 3')
      await expect(dialog.locator('[data-request-waiting]')).toHaveCount(3)
      const frames = await page.evaluate(
        () =>
          (
            globalThis as unknown as {
              inboxFrames: { question: boolean; steps: boolean; top: number }[]
            }
          ).inboxFrames,
      )
      // Without a frame of the tabs alone the late case would not have been met.
      expect(delay === 0 || frames.some(({ question }) => !question)).toBe(true)
      expect(frames.some(({ question, steps }) => question && steps)).toBe(true)
      const tops = frames.map(({ top }) => top)
      expect(Math.max(...tops) - Math.min(...tops), JSON.stringify(frames)).toBeLessThan(1)
    })
