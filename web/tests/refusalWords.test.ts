import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'
import { refusalText, SHARED_GUARDS } from '@/shared/lib/refusalWords.ts'

// Each path is written whole: `tests/web_mentions.py` finds what a test reads by its path.
const source = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const rules = source('../../server/planning/transitions.py')
/** The guards only an agent meets: a person's move is itself the decision they wait for. */
const AGENT_ONLY = ['acceptance_question', 'person_spoke', 'question']

const say = (key: string) => key

it('words every guard a person’s move can meet, in both languages', () => {
  const guards = new Set(
    [...rules.matchAll(/(?:refusals|found)\.append\(\s*\(\s*"([a-z_]+)"/gu)].map(
      ([, name]) => name,
    ),
  )
  for (const name of AGENT_ONLY) guards.delete(name)
  expect(guards.size).toBeGreaterThan(8)
  for (const locale of ['en', 'ru'] as const)
    expect([...guards].filter((name) => !(name in refusalGuardMessages[locale]))).toEqual([])
})

it('tells apart the refusals the server names alike, by phrases it still uses', () => {
  const service = source('../../server/planning/service.py')
  const server = `${rules} ${service} ${source('../../server/planning/deferral.py')}`
  const phrases = Object.entries(SHARED_GUARDS).flatMap(([guard, found]) =>
    found.map(([phrase, key]) => ({ guard, phrase, key })),
  )
  expect(phrases).toHaveLength(8)
  for (const { guard, phrase, key } of phrases) {
    expect(server).toContain(phrase)
    expect(refusalText(`[${guard}] T-1 ${phrase}`, say)).toBe(`workItem.refusal.guard.${key}`)
  }
  // Another refusal under one of these names keeps the server's sentence, which says it.
  const other = '[transition] T-1 cannot be put off: its workflow has no deferred state'
  expect(refusalText(other, say)).toBe(other)
})

it('says each reason once, and keeps the server’s sentence where one has no words', () => {
  const known =
    '[checklist] T-1 has 2 open checklist step(s); tick them; [summary] T-1 has none; [summary] again'
  expect(refusalText(known, say)).toBe(
    'workItem.refusal.guard.checklist workItem.refusal.guard.summary',
  )
  const unknown = '[summary] T-1 has none; [other] something new'
  expect(refusalText(unknown, say)).toBe(unknown)
})
