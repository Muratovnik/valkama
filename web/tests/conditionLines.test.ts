/**
 * What the new-task form reads as conditions: a line each, without the marks of the list it was
 * pasted from, held to the server's limits of 100 conditions of 1000 characters (code points).
 */
import { expect, it } from 'vitest'

import { conditionLines } from '@/features/work-item-compose/conditionLines.ts'

const listOf = (count: number) => Array.from({ length: count }, (_, i) => `- line ${i}`).join('\n')

it('reads a pasted list as clean lines in their order and drops the empty ones', () => {
  const pasted = [
    '- [ ] It imports a file',
    '',
    '  * [x] It names what it skipped  ',
    '- ',
    '- [ ]',
    '2. Two runs give one result',
    '• The report opens',
    'A plain line',
  ].join('\r\n')
  expect(conditionLines(pasted)).toEqual({
    conditions: [
      'It imports a file',
      'It names what it skipped',
      'Two runs give one result',
      'The report opens',
      'A plain line',
    ],
    issue: null,
  })
})

it('keeps what only looks like a mark', () => {
  const lines = [
    '-5 °C is accepted',
    '[link](docs/plan.md) opens',
    '2.5 s at most',
    '**Bold** stays',
  ]
  expect(conditionLines(lines.join('\n')).conditions).toEqual(lines)
})

it('says which line is over the length the server takes, counted in characters', () => {
  expect(conditionLines('🍵'.repeat(1000)).issue).toBeNull()
  expect(conditionLines(`short\n\n- ${'я'.repeat(1012)}`).issue).toEqual({
    kind: 'long',
    line: 3,
    max: 1000,
    over: 12,
  })
})

it('says how many are over the number the server takes', () => {
  expect(conditionLines(listOf(100)).issue).toBeNull()
  expect(conditionLines(listOf(104)).issue).toEqual({ kind: 'many', max: 100, over: 4 })
})
