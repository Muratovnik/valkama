/**
 * The breakdown as a CSV file. The oracle is a file written out by hand from the requirement:
 * a row per value in the table's order with its id, reference and the name the page shows, a
 * model's id where that is its name; seconds, tokens, dollars
 * and unpriced tokens now and before as plain numbers; an absent figure an empty cell and never
 * 0; text quoted as RFC 4180 has it; a single quote before a formula wherever a spreadsheet's
 * separator could start a field; the bounds of both periods and the filters on every row; a byte
 * order mark first and CRLF line ends.
 */
import { describe, expect, it } from 'vitest'

import { csvFileName, spendingCsv } from '@/pages/analytics/utils/spendingCsv.ts'
import { pairKey, valueKey } from '@/pages/analytics/utils/usageValues.ts'

import type { UsageGroupValue } from '@/shared/api/analyticsApi.ts'

import { noTask, task, usageAnswer, value } from './fixtures/analytics.ts'
import type { Stretch } from './fixtures/analytics.ts'

const QUOTED = task(1, 'Fix, the "quote"\nand the line')
const FORMULA = task(2, '=HYPERLINK("http://example.test")')
const BEFORE_ONLY = task(3, '@ the start')

/** This period: three values, one with no price. */
const NOW: Stretch[] = [
  {
    day: 0,
    group: { work_item: QUOTED },
    spend: { seconds: 5400.25, tokens: 1_234_567, cost: 12.345678 },
  },
  {
    day: 1,
    group: { work_item: FORMULA },
    spend: { seconds: 3600, tokens: 1000, cost: null, unpriced: 40 },
  },
  { day: 2, group: { work_item: noTask }, spend: { seconds: 600, tokens: 10, cost: 0.01 } },
]
/** The period before: the first task again, and one that worked only then. */
const BEFORE: Stretch[] = [
  { day: 0, group: { work_item: QUOTED }, spend: { seconds: 3600, tokens: 1000, cost: 1 } },
  { day: 1, group: { work_item: BEFORE_ONLY }, spend: { seconds: 1800, tokens: 300, cost: 0.2 } },
]

/** Three days from Monday 9 November at +03:00, as the read writes them. */
const answer = (before: Stretch[] | null) =>
  usageAnswer({
    first: new Date(Date.UTC(2026, 10, 8, 21)),
    offset: 180,
    days: 3,
    groupBy: ['work_item'],
    stretches: NOW,
    before,
  }).usage

/** The page's names, as a reader sees them in the table. */
function name(value: UsageGroupValue) {
  if (value.unknown) return 'Unknown'
  return value.id === null ? 'No task' : `${value.reference} ${value.title}`
}

const FILTERS = { work_item: [null], project: ['=sum'] }

const csv = (before: Stretch[] | null) =>
  spendingCsv({
    locale: 'en',
    by: 'work_item',
    filters: FILTERS,
    measure: 'time',
    usage: answer(before),
    name,
  })

const HEADER =
  'breakdown,value_id,value_reference,value_name,value_kind,time_seconds,tokens,cost_usd,unpriced_tokens,before_time_seconds,before_tokens,before_cost_usd,before_unpriced_tokens,period_from,period_to,before_from,before_to,filters,input_tokens,cached_read_tokens,cache_write_5m_tokens,cache_write_1h_tokens,output_tokens,reasoning_tokens'

/** The row a task of this title is written in, alone in a period with nothing before it. */
const titledRow = (title: string) => {
  const usage = usageAnswer({
    first: new Date(Date.UTC(2026, 10, 8, 21)),
    offset: 180,
    days: 1,
    groupBy: ['work_item'],
    stretches: [{ day: 0, group: { work_item: task(7, title) }, spend: { seconds: 60 } }],
    before: null,
  }).usage
  return spendingCsv({
    locale: 'en',
    by: 'work_item',
    filters: {},
    measure: 'time',
    usage,
    name,
  }).split('\r\n')[1]
}
const rowNamed = (cell: string) =>
  `work_item,00000000-0000-4000-8000-000000000007,MAIN-7,${cell},category,60,,,0,,,,,2026-11-09T00:00:00+03:00,2026-11-10T00:00:00+03:00,,,,,,,,,`

/** The cells that say which value a lone value of `by` is: its id, reference, name and kind. */
const valueCellsOf = (by: 'model' | 'project' | 'role', group: UsageGroupValue) => {
  const usage = usageAnswer({
    first: new Date(Date.UTC(2026, 10, 8, 21)),
    offset: 180,
    days: 1,
    groupBy: [by],
    stretches: [{ day: 0, group: { [by]: group }, spend: { seconds: 60 } }],
    before: null,
  }).usage
  // The page's names: a project by its name, a role by its words, any other value by its id.
  const pageName = (one: UsageGroupValue) =>
    one.id === 'main' ? 'Main session' : (one.name ?? one.id ?? 'Unknown')
  const row = spendingCsv({
    locale: 'en',
    by,
    filters: {},
    measure: 'time',
    usage,
    name: pageName,
  }).split('\r\n')[1]
  return row?.split(',').slice(1, 5)
}

describe('the breakdown as a CSV file', () => {
  it('exports only the rows shown, in table order, even when a row spent only before', () => {
    const source = {
      by: 'work_item',
      filters: {},
      measure: 'time',
      usage: answer(BEFORE),
      name,
    } as const
    const visibleKeys = [valueKey(BEFORE_ONLY), valueKey(FORMULA)]
    const lines = spendingCsv({ locale: 'en', ...source, visibleKeys }).split('\r\n')
    expect(lines).toHaveLength(4)
    expect(lines.slice(1, -1).map((line) => line.split(',')[2])).toEqual(['MAIN-3', 'MAIN-2'])
    expect(spendingCsv({ locale: 'en', ...source, visibleKeys: [] })).toBe(`\u{FEFF}${HEADER}\r\n`)
  })

  it('keeps only the selected pair of a project when the comparison is absent', () => {
    const project = value('sample')
    const usage = usageAnswer({
      first: new Date(2026, 10, 9),
      days: 1,
      groupBy: ['project', 'model'],
      stretches: [
        { day: 0, group: { project, model: value('large') }, spend: { seconds: 800 } },
        { day: 0, group: { project, model: value('small') }, spend: { seconds: 60 } },
      ],
      before: null,
    }).usage
    const file = spendingCsv({
      locale: 'en',
      by: 'project',
      across: 'model',
      filters: {},
      measure: 'time',
      usage,
      name: (item) => item.id ?? '',
      visibleKeys: [pairKey(project, value('small'))],
    })
    const lines = file.split('\r\n')
    expect(lines).toHaveLength(3)
    expect(lines[1]).toContain('project,sample,,sample,category,model,small,,small,category,60,')
  })

  it('holds every value of both periods, its text safe for a spreadsheet', () => {
    const expected =
      '\u{FEFF}' +
      `${HEADER}\r\n` +
      'work_item,00000000-0000-4000-8000-000000000001,MAIN-1,"Fix, the ""quote""\nand the line",category,5400.25,1234567,12.345678,0,3600,1000,1,0,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,2026-11-06T00:00:00+03:00,2026-11-09T00:00:00+03:00,"{""project"":[""=sum""],""work_item"":[null]}",617284,12345670,246913,,370370,123456\r\n' +
      'work_item,00000000-0000-4000-8000-000000000002,MAIN-2,"\'=HYPERLINK(""http://example.test"")",category,3600,1000,,40,0,0,0,0,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,2026-11-06T00:00:00+03:00,2026-11-09T00:00:00+03:00,"{""project"":[""=sum""],""work_item"":[null]}",500,10000,200,,300,100\r\n' +
      'work_item,,,No task,none,600,10,0.01,0,0,0,0,0,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,2026-11-06T00:00:00+03:00,2026-11-09T00:00:00+03:00,"{""project"":[""=sum""],""work_item"":[null]}",5,100,2,,3,1\r\n' +
      'work_item,00000000-0000-4000-8000-000000000003,MAIN-3,"\'@ the start",category,0,0,0,0,1800,300,0.2,0,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,2026-11-06T00:00:00+03:00,2026-11-09T00:00:00+03:00,"{""project"":[""=sum""],""work_item"":[null]}",,,,,,\r\n'
    expect(csv(BEFORE)).toBe(expected)
  })

  it('leaves the period before empty when it was not read, and lists this period alone', () => {
    const expected =
      '\u{FEFF}' +
      `${HEADER}\r\n` +
      'work_item,00000000-0000-4000-8000-000000000001,MAIN-1,"Fix, the ""quote""\nand the line",category,5400.25,1234567,12.345678,0,,,,,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,,,"{""project"":[""=sum""],""work_item"":[null]}",617284,12345670,246913,,370370,123456\r\n' +
      'work_item,00000000-0000-4000-8000-000000000002,MAIN-2,"\'=HYPERLINK(""http://example.test"")",category,3600,1000,,40,,,,,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,,,"{""project"":[""=sum""],""work_item"":[null]}",500,10000,200,,300,100\r\n' +
      'work_item,,,No task,none,600,10,0.01,0,,,,,2026-11-09T00:00:00+03:00,2026-11-12T00:00:00+03:00,,,"{""project"":[""=sum""],""work_item"":[null]}",5,100,2,,3,1\r\n'
    expect(csv(null)).toBe(expected)
  })

  it('leaves the filters empty for a view with none, and quotes nothing that needs no quotes', () => {
    const text = spendingCsv({
      locale: 'en',
      by: 'model',
      filters: {},
      measure: 'cost',
      usage: usageAnswer({
        first: new Date(Date.UTC(2026, 10, 8, 21)),
        offset: 180,
        days: 1,
        groupBy: ['model'],
        stretches: [
          { day: 0, group: { model: { id: '-model', unknown: false } }, spend: { seconds: 60 } },
        ],
        before: [],
      }).usage,
      name: (value) => value.id ?? 'Unknown',
    })
    // The model is named by its id, as the page names it, in the name's column too.
    expect(text.split('\r\n')[1]).toBe(
      `model,"'-model",,"'-model",category,60,,,0,0,0,0,0,2026-11-09T00:00:00+03:00,2026-11-10T00:00:00+03:00,2026-11-08T00:00:00+03:00,2026-11-09T00:00:00+03:00,,,,,,,`,
    )
  })

  it.each([
    ['a model by its id, as the page shows it', 'model', value('model-alpha'), 'model-alpha'],
    ['a project by its name', 'project', { ...value('p-1'), name: 'Alpha' }, 'Alpha'],
    ["a role by the page's words for it", 'role', value('main'), 'Main session'],
  ] as const)('names %s', (_what, by, group, named) => {
    expect(valueCellsOf(by, group)).toEqual([group.id, '', named, 'category'])
  })

  // Under a `;` or a tab separator each stretch between them is a field a formula can start.
  it.each([
    ['after a semicolon', 'x;=1+1;y', `"x;'=1+1;y"`],
    ['after leading spaces', ' =1+1', `"' =1+1"`],
    ['after a line break', 'first line\n=SUM(A1:A9)', `"first line\n'=SUM(A1:A9)"`],
    ['after a tab', 'a\t+b', `"a\t'+b"`],
    ['after a semicolon and a quotation mark', 'a;"=1+1"', `"a;'""=1+1"""`],
    ['after a tab that starts the cell', '\tnote', `"'\tnote"`],
    ['after a carriage return that starts the cell', '\rnote', `"'\rnote"`],
  ])('shows a formula that starts a field %s', (_where, title, cell) => {
    expect(titledRow(title)).toBe(rowNamed(cell))
  })

  it('leaves a hyphen inside a word and a semicolon before a word as they are', () => {
    expect(titledRow('Re-read the well-known log; then report')).toBe(
      rowNamed('Re-read the well-known log; then report'),
    )
  })

  // A cell with a comma is quoted, and a spreadsheet that splits on commas keeps it whole.
  it.each([
    ['Fix login, -1 offset', '"Fix login, -1 offset"'],
    ['ping @bob, @alice', '"ping @bob, @alice"'],
    ['a,=b', '"a,=b"'],
  ])('leaves what follows a comma as it is: %s', (title, cell) => {
    expect(titledRow(title)).toBe(rowNamed(cell))
  })

  it('is named by the first and the last day of its period, and its breakdown', () => {
    expect(csvFileName(answer(BEFORE), 'work_item')).toBe(
      'agent-usage-2026-11-09-to-2026-11-11-by-work_item.csv',
    )
  })
})
