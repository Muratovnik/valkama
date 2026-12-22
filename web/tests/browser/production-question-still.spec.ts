/**
 * «Needs my answer» opens without moving what it has drawn: the way through the questions used to
 * come after the tabs and push them down, under a pointer already on its way to a question.
 */
import { expect } from '@playwright/test'

import { requestsRow, requestsSection } from './inboxPage.ts'
import { asked, openQuestion } from './questionPage.ts'
import { test } from './test.ts'

// In a narrow section the way through is the question's, whose list stands first.
for (const { width, steps } of [
  { width: 1280, steps: ['Question 1 of 3'] },
  { width: 390, steps: [] },
])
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
      const rail = requestsRow(page)
      await expect(rail).toContainText('3')
      await page.evaluate(() => {
        const frames: { question: boolean; steps: boolean; top: number }[] = []
        Object.assign(globalThis, { inboxFrames: frames })
        const record = () => {
          const section = document.querySelector('.inbox')
          const tabs = section?.querySelector('[role="tablist"]')
          if (section && tabs)
            frames.push({
              top: tabs.getBoundingClientRect().top - section.getBoundingClientRect().top,
              question: Boolean(section.querySelector('[data-request-waiting]')),
              steps: Boolean(section.querySelector('.request-navigator-now')),
            })
          requestAnimationFrame(record)
        }
        requestAnimationFrame(record)
      })
      await rail.click()
      const section = requestsSection(page)
      await expect(section.locator('[data-request-waiting]')).toHaveCount(3)
      await expect(section.locator('.request-navigator-now')).toHaveText(steps)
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
      expect(frames.at(-1)).toMatchObject({ question: true, steps: steps.length > 0 })
      const tops = frames.map(({ top }) => top)
      expect(Math.max(...tops) - Math.min(...tops), JSON.stringify(frames)).toBeLessThan(1)
    })
