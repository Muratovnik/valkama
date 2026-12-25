import type { WatchCondition } from '@/shared/api/composedTextModel.ts'
import type { MomentWords, Say, StateWords } from '@/shared/lib/composedText.ts'
import { outsideConditionText } from '@/shared/lib/outsideConditionText.ts'

const W = 'composed.watch'

/**
 * The condition a watch waits for, from its key and values: a state by its name in the reader's
 * words, a moment as the reader reads it, a count of days in its plural form.
 */
export function watchConditionText(
  message: WatchCondition,
  say: Say,
  state: StateWords,
  moment: MomentWords,
): string {
  switch (message.key) {
    case 'state': {
      const { reference, state: key } = message.values
      return reference === null
        ? say(`${W}.stateGone`, { state: state(key) })
        : say(`${W}.state`, { reference, state: state(key) })
    }
    case 'answer': {
      return say(`${W}.answer`, message.values)
    }
    case 'silence': {
      const { reference, question, days } = message.values
      if (question !== null) return say(`${W}.silence.question`, { question, n: days }, days)
      return reference === null
        ? say(`${W}.silence.gone`, { n: days }, days)
        : say(`${W}.silence.card`, { reference, n: days }, days)
    }
    case 'moment': {
      const { at, quota } = message.values
      return say(`${W}.${quota ? 'quota' : 'moment'}`, { at: moment(at) })
    }
    case 'signal': {
      return say(`${W}.signal`, message.values)
    }
    case 'sessions': {
      return say(`${W}.sessions`)
    }
    case 'script': {
      return say(`${W}.script`, message.values)
    }
    case 'github_commit':
    case 'github_release':
    case 'github_thread':
    case 'package':
    case 'page': {
      return outsideConditionText(message, say)
    }
    case 'unknown': {
      return say(`${W}.unknown`, message.values)
    }
    default: {
      message satisfies never
      throw new TypeError('a watch condition with a key the web does not read')
    }
  }
}
