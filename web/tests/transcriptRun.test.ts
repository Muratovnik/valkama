import { describe, expect, it } from 'vitest'

import { toolName } from '@/features/session-open/toolWords.ts'
import type { ConversationRow } from '@/features/session-open/transcriptRows.ts'
import { callOutcome, runPhrase } from '@/features/session-open/transcriptRun.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

const call = (name: string, id: number): ConversationRow => ({
  entry: { id: String(id), kind: 'tool', name },
  key: String(id),
  waiting: false,
})
const run = (counts: Record<string, number>) =>
  Object.entries(counts)
    .flatMap(([name, count]) => Array.from({ length: count }, () => name))
    .map((name, id) => call(name, id))

function phrase(locale: 'ru' | 'en', counts: Record<string, number>) {
  const { t } = createAppI18n(locale).global
  return runPhrase(run(counts), (key, named, plural) => t(key, named, plural))
}

describe('the phrase of a run of calls', () => {
  it('counts what the calls did, what changed something first, in three parts at most', () => {
    const counts = { Read: 4, Grep: 2, Bash: 5, Edit: 2, Write: 1 }
    expect(phrase('ru', counts)).toBe('3 правки, 5 команд, ещё 6')
    expect(phrase('en', counts)).toBe('3 edits, 5 commands, 6 more')
  })

  it.each([
    ['one kind', { Read: 2 }, '2 reads'],
    [
      'three kinds, each by its name',
      { Grep: 1, Read: 2, Bash: 1 },
      '1 command, 2 reads, 1 search',
    ],
    [
      'the names each client gives its tools',
      { apply_patch: 1, exec_command: 2 },
      '1 edit, 2 commands',
    ],
    [
      'calls of one server by its name',
      { mcp__catalog__find: 1, mcp__catalog__open: 2 },
      '3 catalog calls',
    ],
    [
      'a question put to the reader first',
      { Edit: 1, request_user_input: 1 },
      '1 question to you, 1 edit',
    ],
    ['calls of two servers', { mcp__catalog__find: 1, mcp__depot__open: 1 }, '2 other calls'],
    ['a server among tools it does not own', { mcp__catalog__find: 1, Sleep: 1 }, '2 other calls'],
  ])('reads %s', (_, counts, words) => {
    expect(phrase('en', counts)).toBe(words)
  })
})

it('names a tool of a server by the server and its own name there', () => {
  expect(toolName('mcp__catalog__find_page')).toBe('catalog · find_page')
  expect(toolName('Bash')).toBe('Bash')
  expect(toolName()).toBe('')
})

const result = (status?: 'error' | 'ok') => ({ id: 'result', kind: 'result' as const, status })

describe('the outcome a line says', () => {
  const row = call('Bash', 1)

  it.each([
    ['nothing where the call went as calls do', { ...row, result: result('ok') }, undefined],
    ['nothing for a result with no recorded success', { ...row, result: result() }, undefined],
    ['a failure', { ...row, result: result('error') }, 'error'],
    ['a wait', { ...row, waiting: true }, 'waiting'],
    [
      'a question the reader has yet to answer',
      { ...call('AskUserQuestion', 2), waiting: true },
      'asks',
    ],
    ['a result that is not there', row, 'unknown'],
  ])('is %s', (_, member, outcome) => {
    expect(callOutcome(member)).toBe(outcome)
  })
})
