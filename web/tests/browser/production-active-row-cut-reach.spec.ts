/**
 * A key that moves the highlight in a list whose field keeps focus and names the highlighted row
 * (`aria-activedescendant`), in the real app over the browser double. The oracle is the
 * requirement (`DESIGN.md`, Hints): focus a key brings lays the whole words of the cut texts a
 * row holds as its own at once, several on one line, and a field that names its highlighted row
 * stands on that row, so a key that moves the highlight lays the new row's cut words where the
 * pointer's rest lays them, in the same type, and takes the old row's down; a row whose words
 * are whole lays none.
 * Escape takes the words down and goes no further; with no words up it does what it did. The
 * pointer's path is as before: a highlight it moves lays nothing by focus, and its rest on a cut
 * text lays the words. Rows the page highlights for the words typed lay nothing either, nor do
 * the rows Ctrl+K brings back when it reopens the finder on its words: one Escape closes it, as
 * before. Ctrl+K stood for a move once, and the first Escape took the first row's words down
 * instead. Before, the keys walked these rows with focus in the field and no row's cut words
 * ever showed.
 *
 * At 1440 and 1024 pixels, in both languages, in the task finder (`CommandList`), in a comment's
 * `@` list (`MarkdownSuggestions`) and in the Work filter's menu (`FacetFilter` over
 * `OptionGroups`). At a phone's 390 and 320 only that nothing breaks: the highlighted row's whole
 * words in the window, and no sideways scroll. Each run prints what it measured.
 */
import { expect } from '@playwright/test'
import type { Locator, Page, TestInfo } from '@playwright/test'

import { messages } from '@/shared/i18n/index.ts'

import { record } from './analyticsPage.ts'
import { boardSpace } from './boardFixtures.ts'
import { installDocuments } from './documentBackend.ts'
import { openCard } from './editorPage.ts'
import { openSpace } from './filterPage.ts'
import { openFinder } from './finderPage.ts'
import { pass, wholeText } from './hintFramesPage.ts'
import { planningSpace } from './planningFixtures.ts'
import { test } from './test.ts'

test.use({ actionTimeout: 10_000 })
const check = expect.configure({ timeout: 10_000 })

type Lang = 'en' | 'ru'

/** Two titles longer than a finder row's two lines, around one that fits; a search answers 200. */
const FIRST_TITLE =
  'Read an attached planning store that an older build wrote without migrating it, name every scope the read had to skip instead of dropping it, and keep the store as it was'
const NEXT_TITLE =
  'Replay the ground station queue after a restart, with the handover notes of the night shift read before each pass, the counts checked against the last audit and nothing sent twice'
const SHORT_TITLE = 'Follow-up'

/** A task that fits its row, a file whose name and path run past it, a file whose line does. */
const TASK = {
  work_item_id: '00000000-0000-4000-8000-000000000103',
  planning_space_id: planningSpace.planning_space_id,
  reference: 'MAIN-3',
  title: 'The plan parser',
  state: { name: 'Doing' },
  claim_ref: '',
}
const LONG_FILE =
  'docs/plans/2026/the-second-half/a-file-name-long-enough-to-crowd-out-everything-beside-it-in-any-row.md'
const NOTES = 'docs/notes.md'
const LINE =
  `A line found in the file, ${'long enough to run past any width the list takes, '.repeat(3)}`.trim()

/** Two labels longer than the menu's rows, within the 64 letters a label holds, and one that fits. */
const FIRST_LABEL = 'ground-station/telemetry-replay-and-handover-notes-night-shift'
const NEXT_LABEL = 'hangar/shared-intake-audit-counts-checked-before-each-move'
const SHORT_LABEL = 'ui'

/** Whether the control names `row` as its highlighted row. */
const names = async (control: Locator, row: Locator) =>
  (await control.getAttribute('aria-activedescendant')) === (await row.getAttribute('id'))

/**
 * Which of the row's texts that say their words whole while cut (`v-tooltip.clipped`) are cut
 * now, in reading order: more than the box shows, across or down a clamp.
 */
const cutParts = (row: Locator) =>
  row
    .locator('[data-tooltip-kind="clipped"]')
    .evaluateAll((texts) =>
      texts.map((text) =>
        [text, ...text.querySelectorAll('*')].some(
          (box) => box.scrollWidth > box.clientWidth || box.scrollHeight > box.clientHeight + 1,
        ),
      ),
    )

/**
 * The words a key lays whole for a row whose parts say `words`, in reading order: those of every
 * part from the first cut one to the last, joined by a space as the rows show nothing between
 * them; none where none is cut.
 */
async function laidWords(row: Locator, words: readonly string[]) {
  const cut = await cutParts(row)
  expect(cut, 'one flag for each of the row’s parts').toHaveLength(words.length)
  const [first, last] = [cut.indexOf(true), cut.lastIndexOf(true)]
  return first < 0 ? null : words.slice(first, last + 1).join(' ')
}

/** Where the whole words stand and the type they are drawn in. */
const look = (page: Page) =>
  wholeText(page).evaluate((whole) => {
    const { left, top } = whole.getBoundingClientRect()
    const style = getComputedStyle(whole)
    return {
      left: Math.round(left),
      top: Math.round(top),
      font: `${style.fontStyle} ${style.fontWeight} ${style.fontSize}/${style.lineHeight} ${style.fontFamily}`,
    }
  })

/** The key's words at its row, then the pointer resting on that row's cut part lays the same. */
async function sameAsPointer(page: Page, part: Locator, keyed: Awaited<ReturnType<typeof look>>) {
  await part.hover()
  await check(wholeText(page), 'the pointer’s rest on the cut part lays them').toBeVisible()
  const pointed = await look(page)
  expect(pointed, 'in the place and the type the pointer lays them').toEqual(keyed)
  return pointed
}

/** Where the whole words stand against the window, and whether the page scrolls sideways. */
async function inWindow(page: Page) {
  const box = await wholeText(page).evaluate((whole) => {
    const { left, top, right, bottom } = whole.getBoundingClientRect()
    return { left, top, right, bottom }
  })
  const room = await page.evaluate(() => ({
    width: window.innerWidth,
    height: window.innerHeight,
    sideways: document.documentElement.scrollWidth > window.innerWidth,
  }))
  const outside = box.left < 0 || box.top < 0 || box.right > room.width || box.bottom > room.height
  return { box, room, outside }
}

/** The finder open on the three titles, its field and its rows. */
async function finder(page: Page, lang: Lang, width: number) {
  const dialog = await openFinder(
    page,
    width,
    [FIRST_TITLE, NEXT_TITLE, SHORT_TITLE],
    { name: messages[lang].finder.title },
  )
  const field = dialog.getByRole('combobox')
  const rows = dialog.getByRole('option')
  await page.evaluate(() => document.fonts.ready)
  return { dialog, field, rows }
}

/** A card's comment field with its `@` list open on the task and the two files. */
async function mentions(page: Page, lang: Lang, width: number, height = 900) {
  await page.setViewportSize({ width, height })
  const { comment, drawer } = await openCard(page, async () => {
    await installDocuments(page)
    await page.route('**/api/planning/search?*', (route) =>
      route.fulfill({ json: { interface_version: 'valkama-planning-api', work_items: [TASK] } }),
    )
    await page.route('**/api/documents/search?*', (route) =>
      route.fulfill({
        json: {
          documents: [
            { path: LONG_FILE, line: 0, text: '' },
            { path: NOTES, line: 3, text: LINE },
          ],
        },
      }),
    )
  })
  await comment.click()
  await page.keyboard.type('@pl')
  const list = page.getByRole('listbox', { name: messages[lang].editor.suggestions })
  const rows = list.getByRole('option')
  await check(rows).toHaveCount(3)
  await page.evaluate(() => document.fonts.ready)
  return { comment, drawer, list, rows }
}

/** A row's words in reading order: the name, the title and the line it shows, if any. */
const fileWords = (path: string, text = '') =>
  [path.slice(path.lastIndexOf('/') + 1), path, ...(text ? [text] : [])] as const

/** The Work filter's menu stepped into the labels' values, by the pointer. */
async function labels(page: Page, lang: Lang, width: number, height = 900) {
  const carried: Record<string, string[]> = {
    'MAIN-402': [FIRST_LABEL],
    'MAIN-403': [NEXT_LABEL],
    'MAIN-404': [SHORT_LABEL],
  }
  const items = boardSpace().map((item) => ({ ...item, labels: carried[item.reference] ?? [] }))
  await openSpace(page, { width, height, items })
  const words = messages[lang].workItem.filter
  const field = page.getByRole('combobox', { name: words.label })
  const menu = page.getByRole('listbox', { name: words.menuLabel })
  await field.click()
  await menu.getByRole('option', { name: words.facet.labels, exact: true }).click()
  const values = menu.getByRole('group', { name: words.facet.labels, exact: true })
  const row = (label: string) => values.getByRole('option').filter({ hasText: label })
  await check(row(FIRST_LABEL)).toHaveCount(1)
  await page.evaluate(() => document.fonts.ready)
  return { field, menu, row }
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [1440, 1024])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('↑ and ↓ in the task finder lay the highlighted row’s cut title whole', async ({
        page,
      }, info) => {
        const { dialog, field, rows } = await finder(page, lang, width)
        const whole = wholeText(page)
        const [first, next, short] = [rows.nth(0), rows.nth(1), rows.nth(2)]
        expect(await laidWords(first, [FIRST_TITLE, 'state']), 'the first title is cut').toBe(
          FIRST_TITLE,
        )
        expect(await laidWords(next, [NEXT_TITLE, 'state']), 'and the next').toBe(NEXT_TITLE)
        expect(await laidWords(short, [SHORT_TITLE, 'state']), 'the short one is whole').toBeNull()

        await check(field, 'focus stays in the field').toBeFocused()
        expect(await names(field, first), 'the rows arrived on the first').toBe(true)
        await check(whole, 'rows the words typed brought lay nothing').toBeHidden()

        await page.keyboard.press('ArrowDown')
        expect(await names(field, next)).toBe(true)
        await check(whole, '↓ lays the next row’s cut title at once').toHaveText(NEXT_TITLE)
        const keyed = await look(page)
        await page.screenshot({ path: info.outputPath(`finder-${lang}-${width}.png`) })
        await page.keyboard.press('ArrowDown')
        expect(await names(field, short)).toBe(true)
        await check(whole, 'a row whose title is whole lays none').toBeHidden()
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('ArrowUp')
        expect(await names(field, first)).toBe(true)
        await check(whole, 'the old row’s words go and the new row’s come').toHaveText(FIRST_TITLE)
        await check(whole).toHaveCount(1)

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the words down').toBeHidden()
        await check(dialog, 'and goes no further').toBeVisible()
        await check(field).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await check(whole, 'the next key that moves the highlight lays them again').toHaveText(
          NEXT_TITLE,
        )

        // The pointer moves the highlight onto the short row: the key's words go, and none come.
        await short.locator('.command-title').hover()
        await check.poll(() => names(field, short), 'the pointer moved the highlight').toBe(true)
        await check(whole, 'a highlight the pointer moved lays nothing').toBeHidden()
        const pointed = await sameAsPointer(page, next.locator('.command-title'), keyed)

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the pointer’s words down').toBeHidden()
        await check(dialog).toBeVisible()
        await page.keyboard.press('Escape')
        await check(dialog, 'with no words up, Escape closes the finder as before').toBeHidden()
        await record(info, `finder ${lang} ${width}`, { keyed, pointed })
      })

      test('Ctrl+K reopening the finder on its words lays nothing, and one Escape closes it', async ({
        page,
      }) => {
        const { dialog, field, rows } = await finder(page, lang, width)
        const whole = wholeText(page)
        await page.keyboard.press('Escape')
        await check(dialog).toBeHidden()
        await page.keyboard.press('Control+k')
        await check(dialog, 'open again on the words it kept').toBeVisible()
        await check(field).toHaveValue('main')
        await check(rows).toHaveCount(3)
        await check
          .poll(() => names(field, rows.nth(0)), 'the page highlights the first')
          .toBe(true)
        expect(await laidWords(rows.nth(0), [FIRST_TITLE, 'state']), 'whose title is cut').toBe(
          FIRST_TITLE,
        )
        // Past the time the rows' words would take to lay: a key that opens moves no highlight.
        await pass(page, 600)
        await check(whole, 'the highlight the page put lays nothing').toBeHidden()
        await page.keyboard.press('ArrowDown')
        await check(whole, '↓ still lays the next row’s at once').toHaveText(NEXT_TITLE)
        await page.keyboard.press('Escape')
        await check(whole).toBeHidden()
        await page.keyboard.press('Escape')
        await check(dialog, 'with none up, one Escape closes the finder').toBeHidden()

        await page.keyboard.press('Control+k')
        await check(rows).toHaveCount(3)
        await pass(page, 600)
        await check(whole, 'reopened again: nothing').toBeHidden()
        await page.keyboard.press('Escape')
        await check(dialog, 'and one Escape closes it').toBeHidden()
      })

      test('↑ and ↓ in the @ list lay the highlighted row’s cut words whole', async ({
        page,
      }, info) => {
        const { comment, drawer, list, rows } = await mentions(page, lang, width)
        const whole = wholeText(page)
        const [task, file, notes] = [rows.nth(0), rows.nth(1), rows.nth(2)]
        expect(await laidWords(task, ['MAIN-3', TASK.title, 'state']), 'the task fits').toBeNull()
        const fileCut = await laidWords(file, fileWords(LONG_FILE))
        expect(await cutParts(file), 'its name and its path both cut, laid together').toEqual([
          true,
          true,
        ])
        const notesCut = await laidWords(notes, fileWords(NOTES, LINE))
        expect(fileCut, 'the long file’s row cuts its words').not.toBeNull()
        expect(notesCut, 'the notes’ row cuts its line').toBe(LINE)

        await check(comment, 'focus stays in the field').toBeFocused()
        expect(await names(comment, task)).toBe(true)
        await check(whole, 'the list the words typed opened lays nothing').toBeHidden()

        await page.keyboard.press('ArrowDown')
        expect(await names(comment, file)).toBe(true)
        await check(whole, '↓ lays the file row’s cut words at once').toHaveText(fileCut ?? '')
        const keyed = await look(page)
        await page.screenshot({ path: info.outputPath(`mentions-${lang}-${width}.png`) })
        await page.keyboard.press('ArrowDown')
        await check(whole, 'the old row’s words go and the new row’s come').toHaveText(LINE)
        await check(whole).toHaveCount(1)
        await page.keyboard.press('ArrowDown')
        expect(await names(comment, task), '↓ goes round to the task').toBe(true)
        await check(whole, 'a row whose words are whole lays none').toBeHidden()

        await page.keyboard.press('ArrowUp')
        await check(whole, '↑ lays the notes’ line').toHaveText(LINE)
        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the words down').toBeHidden()
        await check(list, 'and goes no further').toBeVisible()
        await check(comment).toBeFocused()
        await page.keyboard.press('ArrowUp')
        await check(whole, 'the next key that moves the highlight lays them again').toHaveText(
          fileCut ?? '',
        )

        await task.hover()
        await check.poll(() => names(comment, task), 'the pointer moved the highlight').toBe(true)
        await check(whole, 'a highlight the pointer moved lays nothing').toBeHidden()
        const fileParts = await cutParts(file)
        const part = file.locator('[data-tooltip-kind="clipped"]').nth(fileParts.indexOf(true))
        const pointed = await sameAsPointer(page, part, keyed)

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the pointer’s words down').toBeHidden()
        await check(list).toBeVisible()
        await page.keyboard.press('Escape')
        await check(list, 'with no words up, Escape closes the list as before').toBeHidden()
        await check(drawer, 'and leaves the card open').toBeVisible()
        await record(info, `mentions ${lang} ${width}`, { keyed, pointed })
      })

      test('↑ and ↓ in the Work filter’s menu lay the highlighted value’s cut label whole', async ({
        page,
      }, info) => {
        const { field, menu, row } = await labels(page, lang, width)
        const whole = wholeText(page)
        expect(await laidWords(row(FIRST_LABEL), [FIRST_LABEL]), 'the first label is cut').toBe(
          FIRST_LABEL,
        )
        expect(await laidWords(row(NEXT_LABEL), [NEXT_LABEL]), 'and the next').toBe(NEXT_LABEL)
        expect(await laidWords(row(SHORT_LABEL), [SHORT_LABEL]), 'the short one fits').toBeNull()
        await check(field, 'focus stays in the field').toBeFocused()
        expect(await names(field, row(FIRST_LABEL)), 'stepping in lands on the first').toBe(true)
        await check(whole, 'a highlight the pointer’s step put there lays nothing').toBeHidden()

        await page.keyboard.press('ArrowDown')
        expect(await names(field, row(NEXT_LABEL))).toBe(true)
        await check(whole, '↓ lays the value’s cut label at once').toHaveText(NEXT_LABEL)
        const keyed = await look(page)
        await page.screenshot({ path: info.outputPath(`filter-${lang}-${width}.png`) })
        await page.keyboard.press('ArrowDown')
        expect(await names(field, row(SHORT_LABEL))).toBe(true)
        await check(whole, 'a value whose label is whole lays none').toBeHidden()
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('ArrowUp')
        expect(await names(field, row(FIRST_LABEL))).toBe(true)
        await check(whole, 'the old row’s words go and the new row’s come').toHaveText(FIRST_LABEL)
        await check(whole).toHaveCount(1)

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the words down').toBeHidden()
        await check(menu, 'and goes no further').toBeVisible()
        await check(field).toBeFocused()
        await page.keyboard.press('ArrowDown')
        await check(whole, 'the next key that moves the highlight lays them again').toHaveText(
          NEXT_LABEL,
        )

        await row(SHORT_LABEL).hover()
        await check
          .poll(() => names(field, row(SHORT_LABEL)), 'the pointer moved the highlight')
          .toBe(true)
        await check(whole, 'a highlight the pointer moved lays nothing').toBeHidden()
        const pointed = await sameAsPointer(
          page,
          row(NEXT_LABEL).locator('[data-tooltip-kind="clipped"]'),
          keyed,
        )

        await page.keyboard.press('Escape')
        await check(whole, 'Escape takes the pointer’s words down').toBeHidden()
        await check(menu).toBeVisible()
        await page.keyboard.press('Escape')
        await check(menu, 'with no words up, Escape closes the menu as before').toBeHidden()
        await record(info, `filter ${lang} ${width}`, { keyed, pointed })
      })
    })

/** The window's room and the whole words' place in it, kept and printed. */
async function keptInWindow(page: Page, info: TestInfo, name: string) {
  const seen = await inWindow(page)
  await page.screenshot({ path: info.outputPath(`${name}.png`) })
  await record(info, name, seen)
  expect.soft(seen.room.sideways, 'no sideways scroll').toBe(false)
  expect.soft(seen.outside, 'the whole words in the window').toBe(false)
}

for (const lang of ['en', 'ru'] as const)
  for (const width of [390, 320])
    test.describe(`in ${lang} at ${width}px`, () => {
      test.use({ locale: lang === 'ru' ? 'ru-RU' : 'en-US' })

      test('a key on a finder row with a cut title breaks nothing', async ({ page }, info) => {
        const { field, rows } = await finder(page, lang, width)
        await page.keyboard.press('ArrowDown')
        expect(await names(field, rows.nth(1))).toBe(true)
        await check(wholeText(page)).toHaveText(NEXT_TITLE)
        await keptInWindow(page, info, `finder ${lang} ${width}`)
      })

      test('a key on an @ row with cut words breaks nothing', async ({ page }, info) => {
        const { comment, rows } = await mentions(page, lang, width, 844)
        await page.keyboard.press('ArrowDown')
        await page.keyboard.press('ArrowDown')
        expect(await names(comment, rows.nth(2))).toBe(true)
        await check(wholeText(page)).toHaveText(
          (await laidWords(rows.nth(2), fileWords(NOTES, LINE))) ?? '',
        )
        await keptInWindow(page, info, `mentions ${lang} ${width}`)
      })
    })
