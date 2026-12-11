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

/**
 * The letters each row's detail draws, line by line from the top, as a reader sees them: a
 * letter counts where at least half of it stands inside every box between it and the detail
 * that cuts what passes its edges, the detail's own included. A box drawn whole in a line (an
 * inline block or an inline flex) that stands past the end of a box ending its lines in an
 * ellipsis is not drawn at all, whatever of it stands inside: the ellipsis hides such a box whole
 * (CSS Overflow, `text-overflow`). The copy kept for assistive technology is never drawn, and an
 * ellipsis is the browser's, not a letter.
 */
const detailLinesOf = (results: Locator) =>
  results.evaluateAll((options) =>
    options.map((option) => {
      const detail = option.querySelector('.command-detail')
      if (!detail) return []
      // This body is serialized and evaluated in the page, so a module-scope helper would not be
      // in scope there.
      const drawn = (letter: DOMRect, inked: Element) => {
        let [left, top, right, bottom] = [letter.left, letter.top, letter.right, letter.bottom]
        // The outermost box drawn whole in a line between the letter and the box being read.
        let atom: Element | null = null
        let hidden = false
        for (
          let box: Element | null = inked;
          box;
          box = box === detail ? null : box.parentElement
        ) {
          const { display, overflowX, overflowY, textOverflow } = getComputedStyle(box)
          const edges = box.getBoundingClientRect()
          if (overflowX !== 'visible')
            [left, right] = [Math.max(left, edges.left), Math.min(right, edges.right)]
          if (overflowY !== 'visible')
            [top, bottom] = [Math.max(top, edges.top), Math.min(bottom, edges.bottom)]
          if (atom && overflowX !== 'visible' && textOverflow === 'ellipsis') {
            hidden ||= atom.getBoundingClientRect().right > edges.right + 1 / 128
            atom = null
          }
          if (display.startsWith('inline-')) atom = box
        }
        return !hidden && right - left >= letter.width / 2 && bottom - top >= letter.height / 2
      }
      const letters: { box: DOMRect; char: string }[] = []
      const range = document.createRange()
      const texts = document.createTreeWalker(detail, NodeFilter.SHOW_TEXT)
      for (let node = texts.nextNode(); node; node = texts.nextNode()) {
        const inked = node.parentElement
        if (!inked || inked.closest('.visually-hidden')) continue
        // By the text's own offsets, which a range takes: a letter is one of them here.
        const text = node.textContent ?? ''
        for (let at = 0; at < text.length; at += 1) {
          const char = text.charAt(at)
          range.setStart(node, at)
          range.setEnd(node, at + 1)
          const box = range.getBoundingClientRect()
          if (char.trim() && box.width > 0 && drawn(box, inked)) letters.push({ char, box })
        }
      }
      const middle = ({ box }: { box: DOMRect }) => (box.top + box.bottom) / 2
      const lines: (typeof letters)[] = []
      for (const letter of letters.toSorted((a, b) => middle(a) - middle(b))) {
        const line = lines.at(-1)
        if (line && Math.abs(middle(letter) - middle(line[0])) < letter.box.height / 2)
          line.push(letter)
        else lines.push([letter])
      }
      return lines.map((line) =>
        line
          .toSorted((a, b) => a.box.left - b.box.left)
          .map(({ char }) => char)
          .join(''),
      )
    }),
  )

/** A project's name of 80-odd letters, as a long-lived space gets. */
const LONG_SPACE =
  'Field operations planning store, read through the archive the regional teams share'

/**
 * The long name's first word, which the detail draws even beside the longest state: after
 * «Ждёт подтверждения оценки владельцем проекта» a 1440px row has some 60px left for the name.
 */
const LONG_SPACE_START = LONG_SPACE.split(' ')[0]

const LOCALES = [
  {
    locale: 'en-US',
    dialogName: 'Tasks and actions',
    states: ['In development', 'Not triaged', 'Waiting on the owner'] as const,
    longState: 'Waiting on the owner to confirm the estimate',
  },
  {
    locale: 'ru-RU',
    dialogName: 'Задачи и действия',
    states: ['Разработка', 'Не разобрано', 'Ждёт владельца'] as const,
    longState: 'Ждёт подтверждения оценки владельцем проекта',
  },
]

for (const { locale, dialogName, states, longState } of LOCALES)
  test.describe(locale, () => {
    test.use({ locale })

    // A space's long name is cut where the row ends, in an ellipsis whose hint has the whole
    // words, and never hidden whole: drawn as one box, it stood past the detail's end and the row
    // read «Done · …». On a phone it takes the next line whole, cut there, and no dot stands
    // alone at the start or the end of a line: a state cut by its own ellipsis left the dot alone
    // on the line under it.
    for (const width of [1440, 1280, 1024, 390])
      test(`at ${width}px a result cuts a long project name rather than hiding it, no dot at a line's edge`, async ({
        page,
      }) => {
        const results = marked([longState, states[1], states[2]])
        const dialog = await openFinder(page, width, results, {
          name: dialogName,
          spaceName: LONG_SPACE,
        })
        const options = dialog.getByRole('option')
        const titleBoxes = await Promise.all(
          results.map(({ title }) => options.getByText(title, { exact: true }).boundingBox()),
        )
        expect.soft(titleBoxes.map((box) => (box?.width ?? 0) > 0)).toEqual(results.map(() => true))
        const lines = await detailLinesOf(options)
        expect(lines).toHaveLength(results.length)
        for (const drawn of lines) {
          expect(drawn.length).toBeGreaterThan(0)
          expect.soft(drawn.some((line) => line.includes(LONG_SPACE_START))).toBe(true)
          expect
            .soft(drawn.filter((line) => line.startsWith('·') || line.endsWith('·')))
            .toEqual([])
        }
        // Cut, the detail opens its whole words.
        const cut = await cutsOf(options)
        expect.soft(cut[1]?.titleCut).toBe(false)
        expect(cut.map(({ detailCut }) => detailCut)).toEqual(results.map(() => true))
      })

    for (const width of [1440, 1024, 390])
      test(`at ${width}px a result reads its reference, title, state and project in that order, none of them cut`, async ({
        page,
      }) => {
        const results = marked(states)
        const dialog = await openFinder(page, width, results, { name: dialogName })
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
