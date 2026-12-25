/**
 * What a conversation's row says in words: the one line under its name, and the sentence a reader
 * hears. The line gives the state, how long in the largest whole unit, and the task it works on;
 * a conversation on no task says where it runs instead. An answer the reader has opened since is
 * no news, so its row keeps only how long ago it came.
 */
import type { Conversation } from '@/widgets/app-nav/utils/conversations.ts'

import type { LiveSign } from '@/shared/lib/liveSign.ts'
import { ranIn } from '@/shared/lib/sessionNames.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'

/** The catalog's words through a component's own `t` and `d`, handed in so this stays pure. */
interface Words {
  d: (value: Date, format: 'monthDay') => string
  /** A task's workflow state as the owner names it (`useStateName`). */
  stateName: (row: Conversation['tasks'][number]) => string
  t: (key: string, values?: Record<string, unknown>, plural?: number) => string
}

interface Reading {
  now: number
  /** The reader has opened the conversation since its last turn ended. */
  seen: boolean
  /** The stream is lost: what was doing what is not known any more. */
  stale: boolean
}

const atWork = (state: Conversation['state']) => state === 'working' || state === 'agents'

/** The sign before the name; none where there is nothing to follow. */
export function conversationSign(row: Conversation, { seen, stale }: Reading): LiveSign | null {
  if (stale) return null
  switch (row.state) {
    case 'asks': {
      return 'asks'
    }
    case 'agents':
    case 'working': {
      return 'working'
    }
    case 'turnComplete': {
      return seen ? null : 'waiting'
    }
    default: {
      return null
    }
  }
}

function stateWords({ d, stateName, t }: Words, row: Conversation, reading: Reading): string {
  if (row.state === 'ended') return t('liveWork.ended')
  if (row.state === 'past')
    return row.since ? t('liveWork.began', { since: d(new Date(row.since), 'monthDay') }) : ''
  if (row.state === 'idle') return row.tasks[0] ? stateName(row.tasks[0]) : ''
  if (reading.stale) return t('liveWork.stale')
  switch (row.state) {
    case 'asks': {
      return row.reason ? t(`liveWork.waitReason.${row.reason}`) : t('liveWork.doing.asks')
    }
    case 'agents': {
      return t('liveWork.agentsWork', { count: row.agents }, row.agents)
    }
    case 'quiet': {
      return row.since
        ? t('liveWork.quiet', { since: d(new Date(row.since), 'monthDay') })
        : t('liveWork.doing.quiet')
    }
    case 'turnComplete': {
      return reading.seen ? '' : t('liveWork.doing.turnComplete')
    }
    default: {
      return t(`liveWork.doing.${row.state}`)
    }
  }
}

/** How long: nothing under a minute, and nothing where the words are no span of time. */
function span({ t }: Words, { since, state }: Conversation, { now, stale }: Reading): string {
  if (stale || !since || ['agents', 'past', 'quiet'].includes(state)) return ''
  const elapsed = now - Date.parse(since)
  return elapsed >= MINUTE ? spanWords(elapsed, spanWordsOf(t), 1) : ''
}

export function conversationLine(words: Words, row: Conversation, reading: Reading) {
  const [task] = row.tasks
  return {
    /** How many agents work for it, a mark on the line. */
    agents: atWork(row.state) && !reading.stale ? row.agents : 0,
    more: row.session === null ? 0 : Math.max(0, row.tasks.length - 1),
    /** Where it runs, for a conversation no task says it of. */
    place: task ? '' : row.space || ranIn(row),
    span: span(words, row, reading),
    /** Work under way is said by the moving sign before the name, so the line spends no word. */
    state: atWork(row.state) && !reading.stale ? '' : stateWords(words, row, reading),
    task: task?.reference ?? '',
  }
}

/** The line in a sentence, with every task by its name. */
export function conversationSentence(words: Words, row: Conversation, reading: Reading): string {
  const { t } = words
  const { agents, place, span: time } = conversationLine(words, row, reading)
  const state = stateWords(words, row, reading)
  const tasks = row.session === null ? [] : row.tasks
  return [
    [state, time].filter(Boolean).join(' '),
    agents && row.state === 'working' ? t('liveWork.agents', { count: agents }, agents) : '',
    ...tasks.map(({ reference, title }) => `${reference} ${title}`),
    place,
    row.pinned.length ? t('liveWork.pinnedRow') : '',
  ]
    .filter(Boolean)
    .join(', ')
}
