/**
 * How a watch ended, or what put-off work came back with, said in the reader's language from the key and values the server composed
 * it of (`composedTextModel.ts`): what came and what its action did, why its condition will not
 * come, or who cancelled it. The words are `composed.watch.outcome.*` and
 * `composed.watch.did.*`; a refusal is the service's own text and stands as written.
 */
import type { WatchOutcome } from '@/shared/api/composedTextModel.ts'
import type { MomentWords, Say, StateWords } from '@/shared/lib/composedText.ts'
import { outsideOutcomeText } from '@/shared/lib/outsideConditionText.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'

const O = 'composed.watch.outcome'
const D = 'composed.watch.did'

type Did = Extract<WatchOutcome, { key: 'came' }>['values']['did']
type Expected = Extract<WatchOutcome, { key: 'sessions' }>['values']['expected'][number]

/** How it ended, followed by what the watch's action did, when it did more than wake. */
function withDid(said: string, did: Did | undefined, say: Say): string {
  if (!did) return said
  const done = did.key === 'refused' ? say(`${D}.refused`, did.values) : say(`${D}.${did.key}`)
  return say(`${O}.did`, { outcome: said, did: done })
}

/** Sessions as the outcome names them: by the start of their ids. */
const short = (ids: string[]) => ids.map((id) => id.slice(0, 8))

/** The sessions one count is of, as named; one the list leaves out is counted. */
function counted(
  key: 'finished' | 'waiting' | 'expecting',
  n: number,
  named: string[],
  say: Say,
): string {
  const said = say(`${O}.sessions.${key}`, { n }, n)
  if (named.length === 0) return said
  const names = named.join(key === 'expecting' ? '; ' : ', ')
  const more = n - named.length
  return more > 0
    ? say(`${O}.sessions.namedMore`, { said, names, more })
    : say(`${O}.sessions.named`, { said, names })
}

/** A session that ended its turn, with what it waits for. */
function expects(
  { session, on, more }: Expected,
  say: Say,
  state: StateWords,
  moment: MomentWords,
): string {
  const waits = on
    .map((wait) =>
      wait.key === 'condition'
        ? watchConditionText(wait.values.condition, say, state, moment)
        : say(`${O}.sessions.on.${wait.key}`, wait.values),
    )
    .join(', ')
  const names = `${session.slice(0, 8)}: ${waits}`
  return more > 0 ? say(`${O}.sessions.andMore`, { names, more }) : names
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
    case 'sessions': {
      const { count, finished, waiting, asking, expecting, expected, did } = message.values
      const said = [counted('finished', count, short(finished), say)]
      if (waiting > 0) said.push(counted('waiting', waiting, short(asking), say))
      if (expecting > 0) {
        const named = expected.map((one) => expects(one, say, state, moment))
        said.push(counted('expecting', expecting, named, say))
      }
      said.push(say(`${O}.sessions.cloud`))
      return withDid(said.join('; '), did, say)
    }
    case 'script': {
      return withDid(say(`${O}.script`), message.values.did, say)
    }
    case 'script_broken': {
      const { code, did, errors, failure } = message.values
      return withDid(say(`${O}.script_broken.${failure}`, { code, n: errors }, errors), did, say)
    }
    case 'script_changed': {
      const { did, files } = message.values
      // By its name alone: a path is long, and the agent that registers it again has it.
      const names = files.map((path) => path.split(/[\\/]/u).pop()).join(', ')
      return withDid(say(`${O}.script_changed`, { files: names }), did, say)
    }
    case 'script_idle': {
      const { did, off, since } = message.values
      return withDid(
        say(`${O}.script_idle.${off ? 'off' : 'on'}`, { since: moment(since) }),
        did,
        say,
      )
    }
    case 'script_never':
    case 'script_gone':
    case 'ran_out':
    case 'deleted':
    case 'not_waiting': {
      return withDid(say(`${O}.${message.key}`), message.values.did, say)
    }
    case 'item_closed': {
      return say(`${O}.item_closed`)
    }
    case 'item_deleted': {
      return say(`${O}.item_deleted`, message.values)
    }
    case 'closed': {
      const { reference, closed, did, state: key } = message.values
      const said = say(`${O}.closed`, { reference, closed: state(closed), state: state(key) })
      return withDid(said, did, say)
    }
    case 'cannot_come': {
      const { did, goal, reference, state: key } = message.values
      const said = say(`${O}.cannot_come.${goal ? 'goal' : 'task'}`, {
        reference,
        state: state(key),
      })
      return withDid(said, did, say)
    }
    case 'unanswerable': {
      const { did, status } = message.values
      return withDid(say(`${O}.unanswerable.${status}`), did, say)
    }
    case 'checks':
    case 'github_ended':
    case 'github_answered':
    case 'github_missed':
    case 'released':
    case 'published':
    case 'page':
    case 'unreadable': {
      return withDid(outsideOutcomeText(message, say, moment), message.values.did, say)
    }
    case 'owner_answered': {
      return say(`${O}.owner_answered.${message.values.status}`)
    }
    case 'block_forgotten': {
      const { days } = message.values
      return say(`${O}.block_forgotten`, { n: days }, days)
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
    case 'circle': {
      const { circle } = message.values
      return say(`${O}.circle`, { circle: [...circle, ...circle.slice(0, 1)].join(' → ') })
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
