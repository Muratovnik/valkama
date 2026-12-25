import { defineComponent, h } from 'vue'

import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'

import StepSaid from '@/widgets/work-item-inspector/components/StepSaid.vue'

import WorkItemChecks from '@/entities/work-item/components/WorkItemChecks.vue'
import { checkedByRun } from '@/entities/work-item/utils/conditionEvidence.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideReferenceLinks } from '@/shared/lib/referenceLinks.ts'

import { workItemFixture } from '../fixtures/workItem.ts'

const id = '00000000-0000-4000-8000-000000000010'
const step = {
  id,
  text: 'Read the file',
  done: true,
  by_previous_holder: false,
  claimed_by: '',
  done_by: 'agent',
}
const run = {
  id: 8,
  command: 'python3 -m unittest',
  exit_code: 0,
  head: 'a'.repeat(40),
  recorded_at: '2026-12-10T12:33:00.000Z',
  revision: 3,
  project_id: 'p',
  state: 'stale' as const,
}
type Result = NonNullable<WorkItem['verification']>['conditions'][string]
const plugins = (locale: 'ru' | 'en') => [createAppI18n(locale)]

const said = (item: WorkItem, at = 0, locale: 'ru' | 'en' = 'en') => {
  const shown = item.checklist[at]
  if (!shown) throw new Error(`no condition ${at}`)
  return mount(StepSaid, { props: { item, step: shown }, global: { plugins: plugins(locale) } })
}
/** Which conditions of a task name who did or holds them. */
const names = (item: WorkItem) =>
  item.checklist.map((_, at) => said(item, at).find('.step-holder .session-link').exists())
/** A task whose conditions carry these results of a check, in order; none for a bare tick. */
function checkedItem(...results: (Result | null)[]): WorkItem {
  const item = workItemFixture('Review', 8)
  item.checklist = results.map((_, at) => ({
    ...step,
    id: `00000000-0000-4000-8000-00000000001${at}`,
    text: `Condition ${at + 1}`,
  }))
  const conditions: Record<string, Result> = {}
  for (const [at, result] of results.entries())
    if (result) conditions[`00000000-0000-4000-8000-00000000001${at}`] = result
  item.verification = { runs: [run], conditions, unmentioned_paths: [], incomplete: false }
  return item
}

describe('the line under a condition', () => {
  it.each([
    ['current', 'run', 'en', 'Checked by a run'],
    ['failed', 'failed', 'en', 'The check failed'],
    ['stale', 'stale', 'en', 'The check is out of date'],
    ['unknown', 'unknown', 'en', 'The check result is unknown'],
    ['current', 'run', 'ru', 'Проверено запуском'],
    ['failed', 'failed', 'ru', 'Проверка не прошла'],
    ['stale', 'stale', 'ru', 'Проверка устарела'],
    ['unknown', 'unknown', 'ru', 'Итог проверки неизвестен'],
  ] as const)('names a check that is %s as %s in %s, over what was run', (...given) => {
    const [state, mark, locale, word] = given
    const wrapper = said(checkedItem({ ...run, state }), 0, locale)
    const proof = wrapper.get(`[data-evidence="${mark}"]`)
    expect(proof.get('button[aria-expanded]').text()).toBe(word)
    expect(proof.get('button[aria-expanded]').attributes('aria-expanded')).toBe('false')
    // Its command, when it ran in figures on the clock of 24 hours, and on which commit.
    expect(proof.text()).toContain('python3 -m unittest')
    expect(proof.text()).toContain(
      new Date(run.recorded_at).toLocaleString(locale, { hourCycle: 'h23' }),
    )
    expect(proof.text()).toContain('aaaaaaaaaaaa')
    wrapper.unmount()
  })

  it('names who did it, with the verb for a listener alone, and who holds an open one', () => {
    const item = workItemFixture('Review', 8)
    item.checklist = [step, { ...step, done: false, done_by: '', claimed_by: 'worker-b' }]
    const done = said(item)
    expect(done.get('.step-holder .session-link').text()).toBe('agent')
    expect(done.get('.step-holder .visually-hidden').text()).toBe('completed by')
    const open = said(item, 1)
    expect(open.get('.step-holder .session-link').text()).toBe('worker-b')
    expect(open.get('.step-holder').text()).toContain('in work')
    expect(open.find('.visually-hidden').exists()).toBe(false)
  })

  it('names whoever did a done one only where that changes, from who holds the task down', () => {
    const item = workItemFixture('Review', 8)
    item.claim_ref = 'agent'
    const by = ['agent', 'worker-b', 'worker-b', 'agent']
    item.checklist = by.map((done_by, at) => ({ ...step, id: `${id.slice(0, -1)}${at}`, done_by }))
    expect(names(item)).toEqual([false, true, false, true])
    // A closed task is held by nobody, and the card names who held it last.
    expect(names({ ...item, claim_ref: '', last_claim_ref: 'worker-b' })).toEqual([
      true,
      true,
      false,
      true,
    ])
  })

  it('says the reason where the condition carries one instead of a check', () => {
    const wrapper = said(checkedItem({ state: 'skipped', reason: 'Ask the lab to try it' }))
    expect(wrapper.get('[data-evidence="skip"]').text()).toBe('Basis: Ask the lab to try it')
    expect(wrapper.find('button[aria-expanded]').exists()).toBe(false)
  })

  it('says nothing of a check for a bare tick, and is not there with nobody to name', () => {
    const plain = said(checkedItem(null))
    expect(plain.findAll('.step-said > *').map((part) => part.classes())).toEqual([['step-holder']])
    expect(plain.find('[data-evidence]').exists()).toBe(false)
    const item = checkedItem(null)
    item.checklist = [{ ...step, done: false, done_by: '' }]
    expect(said(item).find('.step-said').exists()).toBe(false)
  })

  it('says in words the check behind a tick that waits for a second one', () => {
    const item = checkedItem({ ...run, state: 'current' })
    item.checklist = item.checklist.map((one) => ({ ...one, by_previous_holder: true }))
    const proof = said(item).get('[data-evidence]')
    expect(proof.text()).toContain('python3 -m unittest')
    expect(proof.get('button[aria-expanded]').text()).not.toContain('workItem.')
  })
})

it('counts apart from the other ticks those a run checked as the work is now', () => {
  const skipped = { state: 'skipped', reason: 'By eye' } as const
  const item = checkedItem({ ...run, state: 'current' }, run, skipped, null)
  expect(checkedByRun(item)).toEqual({ n: 1, total: 4 })
  // A condition not done is no tick, and one that waits for a second tick counts as unchecked.
  const [first, ...rest] = item.checklist
  if (!first) throw new Error('no first condition')
  item.checklist = [{ ...first, done: false }, ...rest]
  expect(checkedByRun(item)).toEqual({ n: 0, total: 3 })
  item.checklist = [{ ...first, by_previous_holder: true }, ...rest]
  expect(checkedByRun(item)).toEqual({ n: 0, total: 4 })
})

describe('what the record of the checks adds under the conditions', () => {
  it.each([
    ['en', 'Recent runs (2)', 'Changed files missing from the outcome: 1'],
    ['ru', 'Последние запуски (2)', 'Изменённые файлы, не названные в итоге: 1'],
  ] as const)(
    'lists the runs and the files the outcome leaves out, each behind its line, in %s',
    (locale, runs, files) => {
      const path = `проверки/${'a'.repeat(190)}.txt`
      const item = checkedItem(null, null)
      item.verification = {
        runs: [run, { ...run, id: 9, recorded_at: 'not a time' }],
        conditions: {},
        unmentioned_paths: [path],
        incomplete: true,
      }
      const wrapper = mount(WorkItemChecks, {
        props: { item },
        global: { plugins: plugins(locale) },
      })
      const toggles = wrapper.findAll('button[aria-expanded]')
      expect(toggles.map((toggle) => toggle.text())).toEqual([runs, files])
      expect(wrapper.get('[data-unnamed-files]').text()).toContain(path)
      // A value that is no moment stands as it came.
      expect(wrapper.text()).toContain('not a time')
      expect(wrapper.text()).not.toContain('Invalid Date')
      // The conditions stand in the card's own list and are not said again.
      expect(wrapper.text()).not.toContain('Condition 1')
      wrapper.unmount()
    },
  )

  it('draws nothing with no run and no such file', () => {
    const item = workItemFixture('Review', 8)
    item.verification = { runs: [], conditions: {}, unmentioned_paths: [], incomplete: false }
    const wrapper = mount(WorkItemChecks, { props: { item }, global: { plugins: plugins('en') } })
    expect(wrapper.find('section').exists()).toBe(false)
  })
})

it('opens an unmentioned path through the same file resolver as card text', async () => {
  const path = 'src/with spaces/demo.ts'
  const open = vi.fn()
  const item = {
    ...workItemFixture('Review', 8),
    verification: { runs: [], conditions: {}, unmentioned_paths: [path], incomplete: false },
  }
  const render = () => h(WorkItemChecks, { item })
  const wrapper = mount(
    defineComponent({
      setup() {
        provideReferenceLinks((reference) =>
          reference.kind === 'document' && reference.value === path
            ? { open, title: 'Open in editor' }
            : null,
        )
        return render
      },
    }),
    { global: { plugins: plugins('en') } },
  )
  await wrapper.get('[data-unnamed-files] li [role="button"]').trigger('click')
  expect(open).toHaveBeenCalledOnce()
  wrapper.unmount()
})
