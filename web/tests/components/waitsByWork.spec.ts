/**
 * The waits by task and session. The oracle is what a person asks of the section, which task
 * waited for me: a row names its task and its session, says apart how long it stood until an
 * answer, until a message, the two together and on anything else, and says how long its longest
 * wait for a person was, what it was for and when it stood. The rows stand by the time they waited for a person in all, and by any other
 * column when its heading is pressed; a long list opens on the first twenty of that order.
 */
import { nextTick } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import WaitsByWork from '@/pages/analytics/components/WaitsByWork.vue'

import type { WaitReport } from '@/shared/api/analyticsWaitsApi.ts'

import { noTask, task, value } from '../fixtures/analytics.ts'
import { analyticsI18n } from '../support/analyticsReads.ts'
import { sessionNamesAnswer } from '../support/sessionNames.ts'

type Group = WaitReport['groups'][number]

/** A group whose waits came to `held` seconds, `answer` and `message` of them for a person. */
function waits(
  work_item: NonNullable<Group['subject']>['work_item'],
  [answer, message, held]: [number, number, number],
  state: string,
): Group {
  const session = `a1b2c3d4-${work_item.id ?? 'none'}`
  return {
    count: 2,
    group: `${work_item.id ?? ''}|${session}`,
    held,
    held_background: 0,
    holding_measured: 2,
    longest: [
      {
        agent_id: null,
        at: '2026-11-10T10:00:00.000Z',
        call_id: null,
        held: Math.max(answer, message, 60),
        ran: null,
        session_id: session,
        state,
        work_item_id: work_item.id,
      },
    ],
    median: 60,
    p90: 60,
    person: { answer, message },
    ran: null,
    subject: { executor: value(session), work_item },
  }
}

const mountWaits = (groups: Group[]) =>
  mount(WaitsByWork, {
    props: {
      emptyWords: { empty: 'nothing' },
      example: (one) => ({ href: `/at/${one.session_id}`, stood: ['10:00–10:10'] }),
      groups,
      label: 'Waits',
      span: (seconds: number) => `${seconds} s`,
    },
    global: { plugins: [analyticsI18n()] },
  })
const rows = (page: ReturnType<typeof mountWaits>) => page.findAll('[data-part="work-wait"]')
/** The times of a row, then its longest wait for a person: how long, what for and when. */
const said = (row: ReturnType<typeof rows>[number]) => [
  ...row.findAll('td:not(:last-child)').map((cell) => cell.text()),
  ...row.findAll('td:last-child :is(a, .chart-detail)').map((part) => part.text()),
]

const total = (page: ReturnType<typeof mountWaits>) => page.find('[data-part="waits-total"]')

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the waits by task and session', () => {
  it('name the task and the session, and part a person’s answer, a message and the rest', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(() => Promise.resolve(sessionNamesAnswer([]))),
    )
    const page = mountWaits([
      waits(task(1, 'One'), [600, 60, 700], 'human.question'),
      waits(noTask, [0, 0, 90], 'subagent'),
    ])
    await flushPromises()
    const [one, none] = rows(page)
    if (!one || !none) throw new Error('two groups drew fewer rows')
    expect(one.get('th').text()).toContain('MAIN-1 One')
    // Two sessions of no record whose ids start alike go by the end that tells them apart.
    expect(one.get('th .chart-detail').text()).toBe('00000001')
    // Forty of the seven hundred seconds waited for nobody.
    expect(said(one)).toEqual([
      '660 s',
      '600 s',
      '60 s',
      '40 s',
      '600 s',
      'Question',
      '10:00–10:10',
    ])
    // A row that waited for no person says so by dashes, its longest wait for one among them.
    expect(said(none)).toEqual(['—', '—', '—', '90 s'])
    expect(none.get('td:last-child').text()).toBe('—')
  })

  // Three waits taken from their sum leave a residue of a fraction, not a wait.
  it.each([
    ['what subtraction leaves', [0.1, 0.2, 0.1 + 0.2 + 1e-9], ['—', '—', '—']],
    ['a wait under a second', [0.9, 0, 60.9], ['—', '—', '60 s']],
    ['a wait of one second', [1, 0, 2], ['1 s', '—', '1 s']],
  ] as const)('say %s as it was waited', (_, seconds, figures) => {
    const [row] = rows(mountWaits([waits(noTask, [...seconds], 'human.question')]))
    if (!row) throw new Error('one group drew no row')
    expect(said(row).slice(1, 4)).toEqual([...figures])
  })

  it('are summed over the rows in one sentence, parted where they are of both kinds', () => {
    const both = mountWaits([
      waits(task(1, 'Asked'), [600, 60, 700], 'human.question'),
      waits(task(2, 'Left overnight'), [0, 9000, 9000], 'human.prompt'),
      waits(noTask, [0, 0, 90], 'subagent'),
    ])
    expect(total(both).text()).toBe(
      'Together the sessions waited for you 9660 s: 600 s on questions, 9060 s after their turns.',
    )
    const one = mountWaits([waits(task(2, 'Left overnight'), [0, 9000, 9000], 'human.prompt')])
    expect(total(one).text()).toBe('Together the sessions waited for you 9000 s.')
    // Where nothing waited for a person there is nothing to sum.
    expect(total(mountWaits([waits(noTask, [0, 0, 90], 'subagent')])).exists()).toBe(false)
  })

  it('stand by the whole wait for a person, and by the column whose heading is pressed', async () => {
    const page = mountWaits([
      waits(task(1, 'Asked'), [600, 0, 600], 'human.question'),
      waits(task(2, 'Left overnight'), [0, 9000, 9000], 'human.prompt'),
      waits(task(3, 'Both'), [300, 600, 4000], 'human.prompt'),
    ])
    const order = () => rows(page).map((row) => /MAIN-(\d)/.exec(row.text())?.[1])
    const heading = (words: string) =>
      page.findAll('th button').find((one) => one.text().startsWith(words))
    expect(order()).toEqual(['2', '3', '1'])
    await heading('On a question')?.trigger('click')
    expect(order()).toEqual(['1', '3', '2'])
    await heading('Task and session')?.trigger('click')
    expect(order()).toEqual(['1', '2', '3'])
  })

  it('open on the first twenty in the order given, and show the rest when asked', async () => {
    const page = mountWaits(
      Array.from({ length: 25 }, (_, index) =>
        waits(task(index + 1, `Task ${index + 1}`), [0, 0, 60], 'subagent'),
      ),
    )
    expect(rows(page)).toHaveLength(20)
    expect(rows(page)[0]?.text()).toContain('MAIN-1 ')
    expect(rows(page)[19]?.text()).toContain('MAIN-20 ')
    const more = page.get('.waits-by-work > :last-child')
    expect(more.text()).toBe('Show all 25')
    document.body.append(page.element)
    await more.trigger('click')
    await nextTick()
    expect(rows(page)).toHaveLength(25)
    // The press is gone, so the focus goes on to the first row that came.
    expect(document.activeElement).toBe(rows(page)[20]?.element)
    expect(page.text()).not.toContain('Show all')
  })
})
