/**
 * A row of the task finder reads as one line of text even when its title takes two: the
 * reference, the title's first line and the state stand on one baseline. Centred in the row,
 * the reference hung between the two lines of a long title.
 *
 * On a phone the row keeps that reading order and that look: the title stands beside the
 * reference, and the state and the project go under the title rather than beside the reference.
 * Placed beside the reference, they read before the title, like a card head's state label, and
 * cut by a column a third of the row wide they ended in an ellipsis, whose whole words were laid
 * over them in the state's ink and in another order.
 *
 * At every width, the word a priority glyph keeps for a screen reader is no text the row cuts:
 * counted as cut, a row whose state and project stood whole beside the glyph opened them as a
 * hint, the space first.
 */
import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { openFinder } from './finderPage.ts'
import type { FinderResult } from './finderPage.ts'
import { test } from './test.ts'

const LONG_TITLE =
  'Read an attached planning store that an older build wrote without migrating it, and name every scope the read had to skip instead of dropping it'

/** Three results: two long titles around a short one. */
const titles = [LONG_TITLE, 'Follow-up', `Attached copy: ${LONG_TITLE}`]

/**
 * Where each part of each row stands: the baseline of its first line (a zero-sized inline box
 * stands on the baseline of the line it starts) and its edges.
 */
const partsOf = (results: Locator) =>
  results.evaluateAll((options) =>
    options.map((option) => {
      const part = (selector: string) => {
        const element = option.querySelector<HTMLElement>(selector)
        if (!element) return null
        const probe = document.createElement('span')
        probe.style.cssText = 'display:inline-block;width:0;height:0'
        element.prepend(probe)
        const baseline = probe.getBoundingClientRect().bottom
        probe.remove()
        const { left, right, top, bottom, height } = element.getBoundingClientRect()
        return {
          baseline,
          left,
          right,
          top,
          bottom,
          height,
          lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
        }
      }
      return {
        reference: part('.command-reference'),
        title: part('.command-title'),
        detail: part('.command-detail'),
      }
    }),
  )

/**
 * Which parts of each row are cut, so that they open the whole words of a cut text: a line of
 * their text stands past the edge of a box that cuts what passes it, across by more than the
 * browser's layout step, or down by more than a quarter of the line. The shared copy for assistive
 * technology is never shown, so it is never cut.
 */
const cutsOf = (results: Locator) =>
  results.evaluateAll((options) => {
    // This body is serialized and evaluated in the page, so a module-scope helper would not be
    // in scope there.
    // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
    const isCut = (node: Node, element: Element) => {
      const range = document.createRange()
      range.selectNodeContents(node)
      const lines = [...range.getClientRects()].filter(({ width }) => width > 0)
      let cut = false
      for (let box = node.parentElement; box && element.contains(box); box = box.parentElement) {
        const { overflowX, overflowY } = getComputedStyle(box)
        const edges = box.getBoundingClientRect()
        for (const line of lines) {
          const across = overflowX !== 'visible' && line.right > edges.right + 1 / 128
          const down = overflowY !== 'visible' && line.bottom > edges.bottom + line.height / 4
          cut ||= across || down
        }
      }
      return cut
    }
    const cutIn = (element: Element | null) => {
      if (!element) return null
      const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let cut = false
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const shown = node.textContent?.trim() && !node.parentElement?.closest('.visually-hidden')
        cut ||= Boolean(shown) && isCut(node, element)
      }
      return cut
    }
    return options.map((option) => ({
      titleCut: cutIn(option.querySelector('.command-title')),
      detailCut: cutIn(option.querySelector('.command-detail')),
    }))
  })

// Wide, one line holds the reference, the title and the state; on a phone the title stays beside
// the reference and the state takes the line under the title.
for (const { width, detailBeside } of [
  { width: 1440, detailBeside: true },
  { width: 390, detailBeside: false },
]) {
  test(`at ${width}px a result's reference stands on the baseline of its title's first line`, async ({
    page,
  }) => {
    const dialog = await openFinder(page, width, titles)
    const lines = await partsOf(dialog.getByRole('option'))
    expect(lines).toHaveLength(titles.length)
    // Two of the titles do take two lines, or the row proves nothing.
    expect(
      lines.filter(({ title }) => title && title.height > 1.5 * title.lineHeight),
    ).toHaveLength(2)
    for (const { reference, title, detail } of lines) {
      expect(Math.abs((reference?.baseline ?? 0) - (title?.baseline ?? 0))).toBeLessThanOrEqual(1)
      expect(Math.abs((reference?.baseline ?? 0) - (detail?.baseline ?? 0)) <= 1).toBe(detailBeside)
    }
  })
}

type Part = NonNullable<Awaited<ReturnType<typeof partsOf>>[number]['title']>

/** How a row reads: its parts in the desktop's order and look. */
function readingOf({
  reference,
  title,
  detail,
}: Record<'reference' | 'title' | 'detail', Part | null>) {
  if (!reference || !title || !detail) return { parts: 'missing' }
  const under = detail.top >= title.bottom - 1 && Math.abs(detail.left - title.left) <= 1
  return {
    titleBesideReference: title.left > reference.right,
    titleOnReferenceBaseline: Math.abs(title.baseline - reference.baseline) <= 1,
    detailAfterTitle: detail.left >= title.right || under,
  }
}

const WHOLE_IN_ORDER = {
  titleBesideReference: true,
  titleOnReferenceBaseline: true,
  detailAfterTitle: true,
}

/** Results with every mark a row draws, the state names as long as a workflow's get. */
const marked = (states: readonly [string, string, string]): FinderResult[] => [
  {
    title: 'Search swaps the words of a result row',
    kind: 'bug',
    priority: 'high',
    state: { name: states[0], category: 'active' },
    writable: false,
  },
  {
    title: 'Short task',
    kind: 'task',
    priority: 'medium',
    state: { name: states[1], category: 'triage' },
    writable: true,
  },
  {
    title: 'The state label keeps its width',
    kind: 'improvement',
    priority: 'urgent',
    state: { name: states[2], category: 'blocked' },
    writable: false,
  },
]

for (const { locale, dialogName, states } of [
  {
    locale: 'en-US',
    dialogName: 'Go to a task',
    states: ['In development', 'Not triaged', 'Waiting on the owner'] as const,
  },
  {
    locale: 'ru-RU',
    dialogName: 'Перейти к задаче',
    states: ['Разработка', 'Не разобрано', 'Ждёт владельца'] as const,
  },
])
  test.describe(locale, () => {
    test.use({ locale })

    for (const width of [1440, 1024, 390])
      test(`at ${width}px a result reads its reference, title, state and project in that order, none of them cut`, async ({
        page,
      }) => {
        const results = marked(states)
        const dialog = await openFinder(page, width, results, dialogName)
        const options = dialog.getByRole('option')
        const rows = await partsOf(options)
        expect(rows).toHaveLength(results.length)
        // As on the desktop, the title stands beside the reference, on its baseline, and the
        // state and the project follow it, beside it or under it from its edge.
        expect.soft(rows.map((row) => readingOf(row))).toEqual(rows.map(() => WHOLE_IN_ORDER))
        // No part of a row is cut, so none lays its whole words over it or opens them beside it.
        // `production-whole-text-clamp.spec.ts` shows them laid over a finder title its clamp cuts.
        expect(await cutsOf(options)).toEqual(
          rows.map(() => ({ titleCut: false, detailCut: false })),
        )
      })
  })
