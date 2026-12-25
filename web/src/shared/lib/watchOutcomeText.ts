/**
 * How a watch ended, or what put-off work came back with, said in the reader's language from the key and values the server composed
 * it of (`composedTextModel.ts`): what came and what its action did, why its condition will not
 * come, or who cancelled it. The words are `composed.watch.outcome.*` and
 * `composed.watch.did.*`; a refusal is the service's own text and stands as written.
 */
import type { WatchOutcome } from '@/shared/api/composedTextModel.ts'
import type { MomentWords, Say, StateWords } from '@/shared/lib/composedText.ts'

const O = 'composed.watch.outcome'
const D = 'composed.watch.did'

type Did = Extract<WatchOutcome, { key: 'came' }>['values']['did']

/** What came, followed by what the watch's action did, when it did more than wake. */
function withDid(said: string, did: Did, say: Say): string {
  if (did === null) return said
  const done = did.key === 'refused' ? say(`${D}.refused`, did.values) : say(`${D}.${did.key}`)
  return say(`${O}.did`, { outcome: said, did: done })
}

export function watchOutcomeText(
  message: WatchOutcome,
  say: Say,
  state: StateWords,
  moment: MomentWords,
): string {
  switch (message.key) {
    case 'came': {
      const { reference, state: key, did } = message.values
      return withDid(say(`${O}.came`, { reference, state: state(key) }), did, say)
    }
    case 'answered': {
      return withDid(say(`${O}.answered`), message.values.did, say)
    }
    case 'silent': {
      const { question, days, did } = message.values
      const on = question === null ? 'item' : 'question'
      return withDid(say(`${O}.silent.${on}`, { n: days }, days), did, say)
    }
    case 'moment': {
      const { at, quota, did } = message.values
      return withDid(say(`${O}.${quota ? 'quota' : 'moment'}`, { at: moment(at) }), did, say)
    }
    case 'signal': {
      const { signal, did } = message.values
      return withDid(say(`${O}.signal`, { signal }), did, say)
    }
    case 'script': {
      return withDid(say(`${O}.script`), message.values.did, say)
    }
    case 'script_broken': {
      const { code, errors, failure } = message.values
      return say(`${O}.script_broken.${failure}`, { code, n: errors }, errors)
    }
    case 'ran_out':
    case 'deleted':
    case 'not_waiting': {
      return say(`${O}.${message.key}`)
    }
    case 'closed': {
      const { reference, closed, state: key } = message.values
      return say(`${O}.closed`, { reference, closed: state(closed), state: state(key) })
    }
    case 'unanswerable': {
      return say(`${O}.unanswerable.${message.values.status}`)
    }
    case 'put_off_date': {
      return say(`${O}.put_off_date`, { until: moment(message.values.until) })
    }
    case 'put_off_comments': {
      const { comments } = message.values
      return say(`${O}.put_off_comments`, { n: comments }, comments)
    }
    case 'put_off_item': {
      const { how, reference } = message.values
      return say(`${O}.put_off_item.${how}`, { reference })
    }
    case 'cancelled': {
      return say(`${O}.cancelled.${message.values.by}`)
    }
    default: {
      message satisfies never
      throw new TypeError('a watch outcome with a key the web does not read')
    }
  }
}
