/**
 * The line under an option that carries a Valkama write, said in the reader's language from
 * the key and values the server composed it of (`optionActionModel.ts`): what choosing the
 * option does, and to which card. The words are `composed.action.*`; a card's title, a reason and
 * a summary are the agent's own words and stand as written, and what put-off work waits for is
 * said as everywhere (`untilText`).
 */
import type { OptionActionLine, OptionActionResult } from '@/shared/api/optionActionModel.ts'
import { untilText } from '@/shared/lib/composedText.ts'
import type { MomentWords, Say, StateWords } from '@/shared/lib/composedText.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'

const A = 'composed.action'

/** How the write ended; one not made says why, in the server's words. */
export function endedWords(result: OptionActionResult, say: Say): string {
  const outcome = say(`requests.optionActions.${result.outcome}`)
  return result.why ? say('requests.optionActions.because', { outcome, why: result.why }) : outcome
}

export function actionLine(
  line: OptionActionLine,
  say: Say,
  state: StateWords,
  moment: MomentWords,
): string {
  const named = say(`${A}.named`, { reference: line.values.reference, title: line.values.title })
  switch (line.key) {
    case 'transition': {
      const { reason } = line.values
      const said = say(`${A}.transition`, { named, state: state(line.values.state) })
      return reason ? `${said}: ${reason}` : said
    }
    case 'close': {
      const { state: key, summary } = line.values
      return say(`${A}.close`, { named, state: state(key), done: summary.done })
    }
    case 'tick': {
      return say(`${A}.tick`, { named, step: line.values.step })
    }
    case 'defer': {
      const { reason, then, until } = line.values
      const said = then === 'ask' ? 'defer_ask' : 'defer'
      return say(`${A}.${said}`, { named, until: untilText(until, say, moment), reason })
    }
    case 'defer_when': {
      const { reason, then, until, when } = line.values
      const either = say('composed.until.when', {
        until: untilText(until, say, moment),
        condition: watchConditionText(when, say, state, moment),
      })
      return say(`${A}.${then === 'ask' ? 'defer_ask' : 'defer'}`, { named, until: either, reason })
    }
    case 'link':
    case 'unlink': {
      const { kind, other } = line.values
      return say(`${A}.${line.key}`, { named, kind: say(`${A}.kinds.${kind}`), other })
    }
    default: {
      line satisfies never
      throw new TypeError('an action with a key the web does not read')
    }
  }
}
