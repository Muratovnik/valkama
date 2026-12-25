/**
 * «Needs my answer» with a hundred blocks of one kind, and with more than one page of the list,
 * at the widths its layout changes at and at a phone's width in both languages: every block has
 * its row and is counted, the last one is reached in the list and answered, and a list of 250,
 * past the hundred the list once stopped at and past the 200 of one page, is read whole, the
 * oldest block in it.
 *
 * At 1280px it measures what the first screen of a hundred blocks costs after the press that
 * opens the section, and attaches the numbers to the test (`first-screen`). The wait must not show:
 * the list says it is loading only after 500ms, and a first screen that takes the page's main
 * thread that long fails. The bound is on that thread's own processor time, as DevTools reads it,
 * not on the wall: a machine busy with other work stretched the wall time past 500ms for a screen
 * that took under 200ms alone, and it stretches what the thread spent far less, since it only
 * slows the thread while it runs. The wall time is attached beside it. It is a timed test
 * (`timedChecks.ts`): it runs after the rest of the run, alone.
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { firstOnShow, rowOf } from './inboxPage.ts'
import { asked } from './questionBackend.ts'
import { openKinds } from './questionKindsPage.ts'
import { test } from './test.ts'

const WORDS = {
  en: {
    send: 'Send',
    answered: 'Answer received',
    place: (n: number, m: number) => `Question ${n} of ${m}`,
  },
  ru: {
    send: 'Отправить',
    answered: 'Ответ получен',
    place: (n: number, m: number) => `Вопрос ${n} из ${m}`,
  },
} as const

const CASES = [
  { width: 1280, locale: 'en' },
  { width: 620, locale: 'en' },
  { width: 390, locale: 'en' },
  { width: 390, locale: 'ru' },
] as const

const id = (index: number) => `66666666-6666-4666-8666-${String(index + 1).padStart(12, '0')}`
/** Blocks «Block 001» and on, newest first, each one choice the agent recommends an option in. */
const blocks = (count: number): InputRequestEntry[] =>
  Array.from({ length: count }, (_, index) =>
    asked({
      request_id: id(index),
      prompt: `Block ${String(index + 1).padStart(3, '0')}`,
      created_at: new Date(Date.UTC(2026, 9, 24, 10, 0) - index * 60_000).toISOString(),
    }),
  )

/** The count over the question on show, by its name: a phone draws its numbers alone. */
const placeOn = (section: Locator) => section.locator('.request-navigator button').first()

interface Reading {
  thread: number
  wall: number
}

function reading(metrics: { name: string; value: number }[]): Reading {
  const ms = (name: string) =>
    (metrics.find((metric) => metric.name === name)?.value ?? Number.NaN) * 1000
  return { wall: ms('Timestamp'), thread: ms('ThreadTime') }
}

/**
 * The button's click and the first frame with a block in view are the boundaries.
 * Chromium samples both clocks synchronously at console.timeStamp. Two getMetrics
 * round trips outside the click and the frame also charged work before and after them.
 */
async function pressForFirstScreen(page: Page, rail: Locator) {
  const box = await rail.boundingBox()
  if (!box) throw new Error('The rail has no «Needs my answer» on screen')
  const devtools = await page.context().newCDPSession(page)
  const samples: (Reading & { title: string })[] = []
  devtools.on('Performance.metrics', ({ title, metrics }) => {
    if (title.startsWith('questions-')) samples.push({ title, ...reading(metrics) })
  })
  try {
    // Wait for the thread clock to be ready, including its calibration on Windows.
    await devtools.send('Performance.enable', { timeDomain: 'threadTicks' })
    await rail.evaluate((button, firstId) => {
      button.addEventListener(
        'click',
        () => {
          console.timeStamp('questions-press')
          const first = () =>
            document.querySelector<HTMLElement>('.inbox .request-card[data-visible-request]')
          // Read the question on show every frame in case the list replaced it.
          const onScreen = () => {
            const block = first()
            if (
              block?.dataset.visibleRequest === firstId &&
              block.checkVisibility({ visibilityProperty: true, opacityProperty: true })
            ) {
              const { left, right, top, bottom } = block.getBoundingClientRect()
              const x = (Math.max(0, left) + Math.min(innerWidth, right)) / 2
              const y = (Math.max(0, top) + Math.min(innerHeight, bottom)) / 2
              if (
                left < x &&
                x < right &&
                top < y &&
                y < bottom &&
                block.contains(document.elementFromPoint(x, y))
              ) {
                console.timeStamp('questions-frame')
                return
              }
            }
            requestAnimationFrame(onScreen)
          }
          const observer = new MutationObserver(() => {
            if (!first()) return
            observer.disconnect()
            console.timeStamp('questions-document')
            requestAnimationFrame(onScreen)
          })
          observer.observe(document, { childList: true, subtree: true })
        },
        { capture: true, once: true },
      )
    }, id(0))

    // Start with the card at rest. The first poll can run immediately.
    const now = async () => {
      const { metrics } = await devtools.send('Performance.getMetrics')
      return reading(metrics)
    }
    let before = await now()
    await expect
      .poll(
        async () => {
          const next = await now()
          if (next.wall - before.wall < 100) return false
          const quiet = next.thread - before.thread < 5
          before = next
          return quiet
        },
        { intervals: [100] },
      )
      .toBe(true)

    // A Playwright click takes a trace snapshot during the measurement.
    const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await devtools.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
    for (const type of ['mousePressed', 'mouseReleased'] as const)
      await devtools.send('Input.dispatchMouseEvent', {
        type,
        ...at,
        button: 'left',
        clickCount: 1,
      })
    await expect
      .poll(() => samples.length, {
        message: 'The first question must be visible and reachable after the press',
      })
      .toBeGreaterThanOrEqual(3)
    return samples
  } finally {
    await devtools.detach()
  }
}

async function openBlocks(
  page: Page,
  entries: InputRequestEntry[],
  {
    width,
    locale,
    press,
  }: { locale: string; width: number; press?: (rail: Locator) => Promise<unknown> },
) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  const opened = await openKinds(page, entries, width, { press, nativeClock: Boolean(press) })
  const waiting = opened.section.locator('[data-request-waiting]')
  await expect(waiting).toHaveCount(entries.length)
  return { ...opened, waiting }
}

function firstScreen([start, inserted, frame]: Reading[]) {
  if (!start || !inserted || !frame) throw new Error('Incomplete first-screen readings')
  expect(start.thread).toBeGreaterThan(0)
  expect(inserted.wall).toBeGreaterThan(start.wall)
  expect(inserted.thread).toBeGreaterThan(start.thread)
  expect(frame.wall).toBeGreaterThanOrEqual(inserted.wall)
  expect(frame.thread).toBeGreaterThanOrEqual(inserted.thread)
  return {
    cost: Math.round(frame.thread - start.thread),
    inDocument: Math.round(inserted.wall - start.wall),
    wall: Math.round(frame.wall - start.wall),
  }
}

test(
  'at 1280px the first screen of a hundred blocks comes before the wait would show',
  { tag: '@timed' },
  async ({ page }, testInfo) => {
    let samples: Awaited<ReturnType<typeof pressForFirstScreen>> = []
    await openBlocks(page, blocks(100), {
      width: 1280,
      locale: 'en',
      press: async (rail) => {
        samples = await pressForFirstScreen(page, rail)
      },
    })
    await testInfo.attach('first-screen', {
      body: JSON.stringify(samples),
      contentType: 'application/json',
    })
    expect(samples.map((sample) => sample.title)).toEqual([
      'questions-press',
      'questions-document',
      'questions-frame',
    ])
    const { cost, wall, inDocument } = firstScreen(samples)
    console.log(
      `first screen of 100 blocks at 1280px: thread ${cost} ms, document ${inDocument} ms, frame ${wall} ms`,
    )
    expect(
      cost,
      'The same main thread cannot spend longer than the measured interval',
    ).toBeLessThanOrEqual(wall)
    expect(cost).toBeLessThan(500)
  },
)

for (const { width, locale } of CASES) {
  const words = WORDS[locale]

  test(`at ${width}px in ${locale} a hundred blocks are drawn and counted, and the last is reached and answered`, async ({
    page,
  }) => {
    const { section, requests, show, waiting } = await openBlocks(page, blocks(100), {
      width,
      locale,
    })
    await firstOnShow(section)
    const place = placeOn(section)
    await expect(place).toHaveAccessibleName(words.place(1, 100))

    const last = await show('Block 100')
    await expect(place).toHaveAccessibleName(words.place(100, 100))
    await last.getByRole('radio', { name: 'Keep the comments', exact: true }).check()
    await last.getByRole('button', { name: words.send, exact: true }).click()
    await expect(rowOf(section, 'Block 100')).toContainText(words.answered)
    expect(requests.writes.map((write) => [write.body.id, write.body.answers])).toEqual([
      [id(99), { route: 'keep' }],
    ])
    await expect(waiting).toHaveCount(99)
  })

  test(`at ${width}px in ${locale} a list of 250 is read past one page, the oldest block in it`, async ({
    page,
  }) => {
    const { section, requests, show } = await openBlocks(page, blocks(250), { width, locale })
    await firstOnShow(section)
    await expect(placeOn(section)).toHaveAccessibleName(words.place(1, 250))
    // Two pages, of the most the server gives at once.
    expect(requests.reads.filter((search) => search.includes('status=pending'))).toEqual(
      expect.arrayContaining([
        expect.stringContaining('limit=200'),
        expect.stringContaining('offset=200'),
      ]),
    )
    const oldest = await show('Block 250')
    await expect(oldest.getByRole('radio')).toHaveCount(3)
  })
}
