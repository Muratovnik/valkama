/**
 * The done work estimates are judged by, on the Volumes page. The oracle is DESIGN.md («Volumes»):
 * a row for each project and kind, the most tasks first, ten of them until the rest is asked for;
 * a row opens to its tasks by label, and stays open through a refresh; a row or a label with fewer
 * tasks than an estimate needs gives no median, since no estimate is judged by it.
 */
import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import VolumesView from '@/pages/volumes/VolumesView.vue'

import type { Volumes } from '@/shared/api/volumesReadApi.ts'

import { volumesAnswer, volumesDouble } from '../support/volumesDouble.ts'
import { mountPage } from './volumesPageHost.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

type Row = Volumes['estimates']['rows'][number]
const spread = (median: number) => ({ median, q1: median, q3: median, mean: median })

/** Done tasks of a project; with a label, those of them that carry it. */
const row = (name: string, tasks: number, label: string | null = null): Row => ({
  level: label === null ? 'project_kind' : 'project_kind_label',
  project: { id: name.toLowerCase().replace(' ', '-'), name, unknown: false, combinations: null },
  space: null,
  kind: 'task',
  label,
  tasks,
  agent_seconds: spread(tasks * 60),
  tokens_anew: spread(tasks * 100),
  estimated_api_cost_usd: spread(1),
})

const plain = (text: string) => text.replaceAll('\u{A0}', ' ')

async function open(answers: readonly Row[][]) {
  let reads = 0
  const page = mountPage(
    volumesDouble(() => {
      const rows = answers[Math.min(reads, answers.length - 1)]
      reads += 1
      const basis = rows.reduce((sum, one) => sum + (one.label === null ? one.tasks : 0), 0)
      return volumesAnswer({
        categories: { completed: basis },
        estimates: { min_basis: 5, basis, rows },
      })
    }),
  )
  await flushPromises()
  const part = page.get('[aria-label="Estimates"]')
  return {
    page,
    part,
    lines: () =>
      part
        .findAll('tbody tr')
        .map((line) => line.findAll('th, td').map((cell) => plain(cell.text()))),
    toggle: (name: string) =>
      part.findAll('button[aria-expanded]').find((one) => plain(one.text()) === name),
  }
}

describe('the done work estimates are judged by', () => {
  it('opens a row to its labels and counts those with too few tasks', async () => {
    const { part, lines, toggle } = await open([
      [row('Alpha', 9), row('Alpha', 6, 'docs'), row('Alpha', 4, 'ui'), row('Alpha', 1, 'api')],
    ])
    expect(part.text()).toContain('Judged by 9 done tasks')
    expect(part.text()).toContain('across all dates')
    expect(lines()).toEqual([['Alpha · Task', '9', '9 min', '900']])

    await toggle('Alpha · Task')?.trigger('click')
    expect(toggle('Alpha · Task')?.attributes('aria-expanded')).toBe('true')
    expect(lines()).toEqual([
      ['Alpha · Task', '9', '9 min', '900'],
      ['Label: docs', '6', '6 min', '600'],
      ['2 more labels with fewer than 5 tasks each: too few to judge by.'],
    ])
    const label = part.get('[data-level="project_kind_label"] th').attributes('aria-label')
    expect(plain(label ?? '')).toBe('Alpha · Task, label docs')

    await toggle('Alpha · Task')?.trigger('click')
    expect(lines()).toHaveLength(1)
  })

  it('gives no median of fewer tasks than an estimate needs', async () => {
    const { lines, toggle } = await open([
      [row('Alpha', 5), row('Beta', 4), row('Beta', 4, 'docs')],
    ])
    expect(lines()).toEqual([
      ['Alpha · Task', '5', '5 min', '500'],
      ['Beta · Task', '4', 'too few to judge by'],
    ])
    expect(toggle('Beta · Task')).toBeUndefined()
  })

  it('begins with ten rows and goes on to the rest, the reader put on the first that came', async () => {
    const all = Array.from({ length: 12 }, (_, at) => row(`Project ${at + 1}`, 40 - at))
    const { part, lines } = await open([all])
    expect(lines()).toHaveLength(10)
    const more = part.findAll('button').find((one) => one.text() === 'Show all 12')
    await more?.trigger('click')
    await flushPromises()
    expect(lines()).toHaveLength(12)
    expect(document.activeElement?.textContent).toContain('Project 11')
    expect(part.text()).not.toContain('Show all')
  })

  it('keeps a row open through a refresh that moves it', async () => {
    const alpha = [row('Alpha', 9), row('Alpha', 6, 'docs')]
    const { page, lines, toggle } = await open([alpha, [row('Beta', 20), ...alpha]])
    await toggle('Alpha · Task')?.trigger('click')
    await page.getComponent(VolumesView).vm.refresh()
    await flushPromises()
    expect(lines().map(([name]) => name)).toEqual(['Beta · Task', 'Alpha · Task', 'Label: docs'])
  })
})
