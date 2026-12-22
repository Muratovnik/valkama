/**
 * The words of the answers to one question with a purpose, in the reader's language
 * (`answerWordMessages`): what each answer does (its deed), the button that gives it and what
 * comes of it. Every place that names an answer takes its deed here: the buttons, the choice of
 * one question at a time, the form's options, and the line that says how it was answered.
 */
import { askedAs, LATER } from '@/features/input-requests/utils/agentProposal.ts'

import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

type Request = InputRequestEntry['request']

/** How a word is said: a message by its key, a state's name by its key, a day as the reader reads it. */
export interface Speech {
  knows: (key: string) => boolean
  /** Whether a day, as the service reads it, has come. */
  passed: (until: string) => boolean
  say: (key: string, values?: Record<string, unknown>) => string
  state: (key: string) => string
  until: (value: string) => string
}

const K = 'requests.kinds'

/** A deed as it starts a button or a line of its own. */
export function capital(text: string): string {
  return `${text.charAt(0).toLocaleUpperCase()}${text.slice(1)}`
}

/** What the question's own values name: its goal, the state, and whether it closes a goal or a stage. */
function named(request: Request) {
  const values: Record<string, unknown> = { ...request.prompt_message?.values }
  const text = (key: string) => (typeof values[key] === 'string' ? values[key] : '')
  return { goal: text('goal'), kind: text('kind'), state: text('state') }
}

/**
 * Which close a confirmation is about, as the server carries each out: Valkama's own question
 * (`asked`) ticks what stands open and leaves a refused close to the next session, an agent's
 * close (`agent`) ticks nothing of its own, and one with nothing under it is left to nobody ('').
 */
function closing({ action, prompt_message: message }: Request) {
  if (message?.key === 'confirm_agent_empty') return ''
  if (action?.point === 'goal_close') return 'agent'
  return message?.key === 'confirm_asked' ? 'asked' : ''
}

export function answerWords(request: Request, { knows, passed, say, state, until }: Speech) {
  const about = askedAs(request)
  const { goal, kind, state: key } = named(request)
  const closes = closing(request)
  const values = { goal, state: key ? state(key) : '' }
  /** The message of an option in a group of them, by the first of its forms the catalogue has. */
  const messageOf = (group: string, ...forms: string[]) =>
    forms.map((form) => `${K}.${group}.${about}.${form}`).find((form) => knows(form)) ?? ''

  /** What an option does, in lower case; empty for one the service added after these words. */
  function deed(option: string, day = ''): string {
    const message = messageOf('deeds', `${option}_${kind}`, option)
    if (!message) return ''
    const said = say(message, values)
    return day ? say(`${K}.until`, { deed: said, until: until(day) }) : said
  }

  /**
   * What comes of an option, a sentence; empty where the question does not say enough for it.
   * Work that goes on waits all the same where a goal over it waits for the person's word.
   */
  function effect(option: string, { day = '', listed = false, onWord = false } = {}): string {
    const message = messageOf(
      'effects',
      ...(day && option === LATER ? [`${option}_by`] : []),
      ...(listed ? [`${option}_listed`] : []),
      ...(onWord || request.waits_on ? [`${option}_word`] : []),
      ...(closes ? [`${option}_${closes}`] : []),
      `${option}_${kind}`,
      option,
    )
    return message ? say(message, { ...values, until: day ? until(day) : '' }) : ''
  }

  return {
    deed,
    effect,
    /** The button that approves the agent's proposal. */
    approval: (option: string, said: string) =>
      about === 'condition' && option === 'allow'
        ? say(`${K}.approveCondition`)
        : say(`${K}.approve`, { deed: said }),
    counted: (said: string, n: number) => say(`${K}.counted`, { deed: said, n }),
    /** A deed whose work starts on the person's word. */
    onWord: (said: string) => say(`${K}.onWord`, { deed: said }),
    opens: (said: string) => say(`${K}.opens`, { deed: said }),
    /** An option as the form and the fold name it; empty for one these words do not know. */
    option(option: string): string {
      if (about !== 'consent') return capital(deed(option))
      const message = `${K}.consentAnswers.${option}`
      return knows(message) ? say(message) : ''
    },
    otherDay: () => say(`${K}.otherDay`),
    /** Why the agent's day cannot be taken; empty while it can. */
    passed: (day: string) => (passed(day) ? say(`${K}.untilGone`) : ''),
    /** Why a review cannot be accepted while its return is being written. */
    toFixWritten: () => say(`${K}.toFixWritten`),
    tickFirst: () => say(`${K}.tickFirst`, { drop: capital(deed('drop')) }),
  }
}

export type AnswerWords = ReturnType<typeof answerWords>
