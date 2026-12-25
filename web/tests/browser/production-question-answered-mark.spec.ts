/** Where the check of an answered option stands: at the end of its first line, whatever its length. */
import { expect } from '@playwright/test'

import type { InputRequestField } from '@/shared/api/inputRequestModel.ts'

import { asked } from './questionBackend.ts'
import { openQuestion } from './questionPage.ts'
import { test } from './test.ts'

const LONG = 'Move them to the threads and keep the old addresses working. '.repeat(3).trim()
const field = (id: string): InputRequestField => ({
  id,
  label: `Route ${id}`,
  type: 'choice',
  required: true,
  options: [
    { id: 'move', label: LONG },
    { id: 'keep', label: 'Keep them' },
  ],
})

for (const width of [1280, 390])
  test(`the check stands at one edge for a short answer and a long one at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    const { card } = await openQuestion(page, [
      asked({
        status: 'answered',
        fields: [field('a'), field('b')],
        answers: { a: 'move', b: 'keep' },
        own: {},
        field_notes: {},
        answered_by: 'user',
        by_person: true,
        resolved_at: '2026-10-24T12:00:00Z',
        revision: 2,
        answer_version: 1,
      }),
    ])
    const chosen = card.locator('.request-option.is-chosen')
    await expect(chosen).toHaveCount(2)
    const places = await chosen.evaluateAll((rows) =>
      rows.map((row) => {
        const words = row.querySelector('.request-option-label')
        const check = row.querySelector('svg')?.getBoundingClientRect()
        if (!words || !check) throw new Error('no words or no check')
        const range = document.createRange()
        range.selectNodeContents(words)
        const lines = [...range.getClientRects()]
        const [first] = lines
        if (!first) throw new Error('no line')
        return {
          clear: check.left - Math.max(...lines.map(({ right }) => right)),
          end: check.right,
          lines: new Set(lines.map(({ top }) => Math.round(top))).size,
          off: Math.abs((first.top + first.bottom) / 2 - (check.top + check.bottom) / 2),
        }
      }),
    )
    expect(places[0]?.lines).toBeGreaterThan(1)
    expect(places[1]?.lines).toBe(1)
    for (const { clear, off } of places) {
      expect(off).toBeLessThanOrEqual(1)
      expect(clear).toBeGreaterThanOrEqual(0)
    }
    const ends = places.map(({ end }) => end)
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(0.5)
  })
