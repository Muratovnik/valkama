/**
 * What a wait draws: the parts of the screen that is coming, each where it will stand and about
 * as large, so the read answers into a place already laid out. A form is a tree of parts, and
 * `WaitPart` draws one the same way whatever form it is in.
 */
type Look =
  /** Bars, in place of words: a heading, a line, a quieter and shorter line. */
  | 'title'
  | 'line'
  | 'quiet'
  /** Filled boxes: a chip or a button, and a picture as tall as its size. */
  | 'chip'
  | 'block'
  /** What holds others: one under another, side by side, in as many columns as fit. */
  | 'stack'
  | 'row'
  | 'grid'
  | 'cards'
  | 'columns'
  /** What stands beside a sheet, as wide as its size: a list whose choice opens there. */
  | 'side'
  /** The same on a ground of its own: a sheet on the page, a tile on a sheet. */
  | 'sheet'
  | 'tile'

export interface WaitPartSpec {
  look: Look
  parts?: readonly WaitPartSpec[]
  /** A bar's or a chip's width, a picture's height, the least width of a grid's column. */
  size?: string
}

const bar =
  (look: 'chip' | 'line' | 'quiet' | 'title') =>
  (size: string): WaitPartSpec => ({ look, size })
const title = bar('title')
const line = bar('line')
const quiet = bar('quiet')
const chip = bar('chip')
const block = (size: string): WaitPartSpec => ({ look: 'block', size })
const holder =
  (look: 'cards' | 'columns' | 'row' | 'sheet' | 'stack' | 'tile') =>
  (...parts: WaitPartSpec[]): WaitPartSpec => ({ look, parts })
const stack = holder('stack')
const row = holder('row')
const sheet = holder('sheet')
const tile = holder('tile')
const columns = holder('columns')
const cards = holder('cards')
const grid = (size: string, ...parts: WaitPartSpec[]): WaitPartSpec => ({
  look: 'grid',
  parts,
  size,
})
const side = (size: string, ...parts: WaitPartSpec[]): WaitPartSpec => ({
  look: 'side',
  parts,
  size,
})
const times = (count: number, part: WaitPartSpec) => Array.from({ length: count }, () => part)

/** A name with what is said under it, as every list of the product writes a row. */
const entry = stack(line('72%'), quiet('34%'))
const paragraph = stack(line('96%'), line('100%'), line('58%'))
const boardTile = tile(quiet('38%'), line('92%'), line('64%'), quiet('46%'))
const taskLines = stack(line('88%'), line('52%'), quiet('30%'))
const field = row(quiet('6rem'), chip('7rem'))
const node = tile(quiet('46%'), line('88%'))

const cardBody = [
  stack(...times(5, field)),
  row(chip('5rem'), chip('5rem'), chip('5rem'), chip('5rem')),
  stack(line('28%'), paragraph),
  stack(line('22%'), paragraph, paragraph),
]

export const WAIT_FORMS = {
  /** One value or a word, where a figure or a name will stand. */
  value: [line('4rem')],
  /** A few lines, in a section or a dialog. */
  lines: [paragraph],
  /** A few short lines: what a search or a menu will offer. */
  options: [line('64%'), line('82%'), line('48%')],
  /** A list's rows, on the host's own ground. */
  rows: times(5, entry),
  board: [
    columns(
      sheet(line('44%'), ...times(6, boardTile)),
      sheet(line('56%'), ...times(6, boardTile)),
      sheet(line('38%'), ...times(5, boardTile)),
      sheet(line('48%'), ...times(3, boardTile)),
    ),
  ],
  /** Tasks in a list. */
  tasks: [sheet(...times(10, row(quiet('4.5rem'), taskLines, quiet('6rem'), quiet('4rem'))))],
  graph: [
    columns(
      sheet(line('70%'), node, node),
      sheet(line('54%'), node, node, node),
      sheet(line('62%'), node),
      sheet(line('48%'), node, node),
    ),
  ],
  /** One task, and one whose title already stands. */
  card: [title('82%'), ...cardBody],
  cardBody,
  /** Cards side by side. */
  cards: [cards(...times(8, block('3.5rem')))],
  /** Questions: whom they are from, and one opened beside them. */
  questions: [
    row(
      side('19rem', ...times(6, entry)),
      sheet(title('62%'), paragraph, ...times(3, tile(line('54%'), quiet('78%'))), chip('8rem')),
    ),
  ],
  conversation: [
    row(stack(), tile(line('16rem'), line('11rem'))),
    paragraph,
    quiet('30%'),
    paragraph,
    row(stack(), tile(line('12rem'))),
    paragraph,
    quiet('36%'),
    paragraph,
  ],
  /** A plot under its heading and its legend. */
  plot: [line('46%'), quiet('64%'), block('14rem')],
  /** Figures, a plot and the rows under it. */
  report: [
    line('46%'),
    grid('8rem', ...times(8, block('6rem'))),
    block('16rem'),
    ...times(4, entry),
  ],
  /** A wide table's rows. */
  table: [
    row(quiet('7rem'), quiet('6rem'), stack(quiet('30%'))),
    ...times(7, row(line('7rem'), line('6rem'), stack(line('88%'), quiet('72%')))),
  ],
  /** A group of settings: what each row sets, and its control at the end. */
  fields: times(2, row(entry, chip('6rem'))),
  /** The checks of an installation, or a whole page of settings. */
  settings: [line('28%'), ...times(5, row(entry, chip('6rem')))],
  /** A document. */
  text: [title('58%'), paragraph, paragraph, line('30%'), paragraph],
} as const satisfies Record<string, readonly WaitPartSpec[]>

export type WaitForm = keyof typeof WAIT_FORMS

/** The forms a whole screen waits in. They end at the window's foot, however much would follow. */
export const WAIT_SCREENS: ReadonlySet<WaitForm> = new Set([
  'board',
  'card',
  'cardBody',
  'conversation',
  'graph',
  'questions',
  'report',
  'settings',
  'table',
  'tasks',
  'text',
])
