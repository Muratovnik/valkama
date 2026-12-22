/**
 * A question Valkama asks stands under a head that names its card by number and title, and over
 * buttons that say what each does (DESIGN.md, the kinds of question): its words say neither the
 * number nor the title again, say what an agent proposes or asks for and never that it was
 * done, and repeat none of the answers. What is proposed comes before the agent's own words,
 * which may run long and fold away under «Show all».
 *
 * The words of the answers themselves are one dictionary: one word never leads to two acts.
 */
import { describe, expect, it } from 'vitest'

import type { PromptMessage } from '@/shared/api/composedTextModel.ts'
import { messages } from '@/shared/i18n/index.ts'

import { prompt, QUESTIONS } from './support/composedQuestions.ts'
import type { Locale } from './support/composedQuestions.ts'

const LOCALES: Locale[] = ['en', 'ru']
const asked = QUESTIONS.flatMap(([message]) => LOCALES.map((locale) => [message, locale] as const))
/** The questions about an agent's write that waits for the answer: nothing of it is done yet. */
const WAITING = new Set<PromptMessage['key']>([
  'task_filed',
  'task_moved_in',
  'task_moved_to',
  'goal_proposed',
  'put_off_asked',
  'cancel_asked',
  'cancel_consent',
  'confirm_agent',
  'confirm_agent_empty',
  'steps_asked',
])
/** The agent's own words a prompt carries, which may run long and fold away. */
const agentWords = (message: PromptMessage) =>
  'reason' in message.values && typeof message.values.reason === 'string'
    ? message.values.reason
    : null

describe('a question under the head of its block', () => {
  it.each(asked)(
    '%j in %s says neither the number nor the title of its own card',
    (message, locale) => {
      const said = prompt(message, locale)
      if ('title' in message.values) expect(said).not.toContain(message.values.title)
      if ('reference' in message.values) expect(said).not.toContain(message.values.reference)
    },
  )

  const waiting = asked.filter(([message]) => WAITING.has(message.key))
  it('has an example of every write that waits for the answer', () => {
    expect(new Set(waiting.map(([message]) => message.key))).toEqual(WAITING)
  })

  it.each(waiting)(
    '%j in %s says what is proposed or asked for, as not done yet',
    (message, locale) => {
      const said = prompt(message, locale)
      const ASKS = {
        en: /^(?:An agent|Another session's agent) (?:proposes|asks to)\b/u,
        ru: /^Агент (?:другой сессии )?(?:предлагает|просит)(?!\p{L})/u,
      }
      expect(said).toMatch(ASKS[locale])
    },
  )

  it.each(waiting.filter(([message]) => agentWords(message)))(
    '%j in %s says the proposal before the agent’s own words',
    (message, locale) => {
      const said = prompt(message, locale).toLowerCase()
      const reason = (agentWords(message) ?? '').toLowerCase()
      expect(said.indexOf(reason)).toBeGreaterThan(said.search(/[.\n]/u))
    },
  )
})

/** What each answer of each question does: the act a word may name, and no other. */
const ACTS: Record<string, Record<string, string>> = {
  review: { accept: 'close the task as done', return: 'send the result back' },
  triage: { do: 'take new work on', later: 'put it off', drop: 'cancel it' },
  goal: { do: 'take new work on', later: 'put it off', drop: 'cancel it' },
  return: { do: 'put it back in the queue', later: 'put it off once more', drop: 'cancel it' },
  put_off: {
    do: 'leave it accepted',
    later: 'put it off',
    drop: 'cancel the goal',
    drop_stage: 'cancel the stage',
  },
  task: {
    do: 'take new work on',
    later: 'put it off',
    out: 'keep it out of the goal',
    drop: 'cancel the task',
  },
  task_filed: {
    do: 'add it to the goal',
    later: 'put it off',
    out: 'keep a filed task out',
    drop: 'cancel the task',
  },
  task_moved_in: {
    do: 'move it into the goal',
    later: 'put it off',
    out: 'leave it where it was',
    drop: 'cancel the task',
  },
  task_moved_to: {
    do: 'move it to a state',
    later: 'put it off',
    out: 'take it out of the goal',
    drop: 'cancel the task',
  },
  condition: { allow: 'change the conditions', keep: 'leave the conditions' },
  cancel: { cancel: 'cancel work', keep: 'leave the work' },
  confirm: {
    confirm: 'close it',
    confirm_goal: 'close the goal',
    confirm_stage: 'close the stage',
    leave: 'leave it open',
    leave_stage: 'leave it open',
  },
}

describe.each(LOCALES)('the words of the answers in %s', (locale) => {
  const { deeds, effects } = messages[locale].requests.kinds
  const said = Object.entries(deeds).flatMap(([about, words]) =>
    Object.entries(words).map(([option, word]) => ({ about, option, word })),
  )

  it('name every answer this knows the act of', () => {
    expect(said.length).toBeGreaterThan(30)
    for (const { about, option } of said) expect(ACTS[about]?.[option], option).toBeTruthy()
  })

  it('never lead by one word to two acts', () => {
    const acts = new Map<string, Set<string>>()
    for (const { about, option, word } of said)
      acts.set(word, (acts.get(word) ?? new Set()).add(ACTS[about]?.[option] ?? ''))
    const several = [...acts].filter(([, found]) => found.size > 1).map(([word]) => word)
    expect(several).toEqual([])
  })

  it('say what comes of each answer', () => {
    // A task's question that does not say what is asked of it promises nothing but its cancel.
    const plain = said.filter(
      ({ about, option }) =>
        !/_(?:goal|stage)$/u.test(option) && (about !== 'task' || option === 'drop'),
    )
    const kinds: Record<string, Partial<Record<string, string>> | string> = effects
    const missing = plain.filter(({ about, option }) => {
      const words = kinds[about]
      return typeof words !== 'object' || !words[option]
    })
    expect(plain.length).toBeGreaterThan(25)
    expect(missing).toEqual([])
  })
})
