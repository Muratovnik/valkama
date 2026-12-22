/**
 * What a row of the side panel's list says in words: its second line, under the title, what its
 * hint adds to what the row draws (`rowHidden`), and the sentence its accessible name says whole.
 *
 * The second line is an item's number, what the session is doing, `working`, `asking` or
 * `waiting`, how long, the agents on it, and where it belongs: the goal of an item, the folder of
 * a session that has a title of its own, unless it is the main project of the space. It comes in
 * parts (`rowLine`), since they give way one by one (`NavWorkDetail`). How long counts from when the session began what it does now, in
 * the largest whole unit of days, hours and minutes, and says nothing under a minute. A
 * row that left the frame says that its work ended instead.
 *
 * The sentence says what the row is, where it belongs, the state with what it means, how long
 * and the agents on it: asking is a session stopped in the middle of a turn for a permission or
 * an answer. Waiting means no current work is detected. Held means no work is detected on
 * this item despite session activity. Quiet means no signal since a date.
 */
import { rowNumber } from '@/widgets/app-nav/utils/liveList.ts'
import type { ItemEntry, LiveEntry } from '@/widgets/app-nav/utils/liveList.ts'

import type { SessionTurn } from '@/shared/api/liveFrameModel.ts'
import type { LiveState, WaitReason } from '@/shared/api/liveWorkModel.ts'
import { liveSign, noticeTimeFormat } from '@/shared/lib/liveSign.ts'
import type { LiveSign } from '@/shared/lib/liveSign.ts'
import { MINUTE, spanWords, spanWordsOf } from '@/shared/lib/timeSpan.ts'

/** The catalog's words through a component's own `t` and `d`, handed in so this stays pure. */
export interface Words {
  turns?: TurnReads
  d: (value: Date, format: Record<string, string>) => string
  /** The item's workflow state as the owner names it (`useStateName`). */
  stateName: (row: ItemEntry['row']) => string
  t: (key: string, values?: Record<string, unknown>, plural?: number) => string
}

const QUIET_DAY = { month: 'short', day: '2-digit' } as const

/** How long since `since`, as the row says it; empty under a minute or with no time. */
function spanSince(t: Words['t'], since: string | null, now: number): string {
  if (since === null) return ''
  const elapsed = now - Date.parse(since)
  return elapsed >= MINUTE ? spanWords(elapsed, spanWordsOf(t), 1) : ''
}

interface Live {
  agents: number
  asks: boolean
  since: string | null
  state: LiveState | null
  wait_reason?: WaitReason
}

const liveOf = (entry: LiveEntry): Live => (entry.kind === 'item' ? entry.row : entry.session)

type TurnReads = Readonly<Record<string, SessionTurn>> | undefined
type RowStatus = LiveSign | 'turnComplete'

/** A completed turn is confirmed by the matching session's own turn and timestamp. */
export function rowStatus(entry: LiveEntry, turns: TurnReads): RowStatus | null {
  const live = liveOf(entry)
  const sign = liveSign(live.state, live.asks)
  if (sign !== 'waiting') return sign
  const session = entry.kind === 'item' ? entry.row.executor?.session : entry.session.session
  const turn = session ? turns?.[session] : undefined
  return turn?.state === 'waiting' && !turn.wait_reason && turn.since === live.since
    ? 'turnComplete'
    : sign
}

function doing(t: Words['t'], live: Live, sign: RowStatus | null): string {
  if (sign === 'asks' && live.wait_reason) return t(`liveWork.waitReason.${live.wait_reason}`)
  return sign === null ? '' : t(`liveWork.doing.${sign}`)
}

/** Where a row belongs, as its second line ends: an item's goal, a titled session's folder. */
function context(entry: LiveEntry): string {
  if (entry.kind === 'item') return entry.goal ?? ''
  return entry.session.title === null || entry.mainFolder ? '' : entry.session.folder
}

/** A row's second line in its parts, each empty where the row has nothing to say. */
export interface RowLine {
  agents: number
  number: string
  place: string
  span: string
  state: string
  /** The line in full, for its hint. */
  whole: string
}

/**
 * The state and how long a row draws. A row the frame dropped keeps its last state only to keep
 * its place while it fades; its line says that the work ended, as its hint does, and never a time
 * that no longer runs. A row in a fold or among the pinned (`lines` of 1) leaves its state to the
 * fold's words and the hint, but for a closed item's.
 */
function drawnState(words: Words, entry: LiveEntry, now: number, lines: 1 | 2) {
  const { t } = words
  if (lines === 1) {
    const closed = entry.kind === 'item' && entry.row.is_terminal
    return { state: closed ? words.stateName(entry.row) : '', span: '' }
  }
  if (entry.kind === 'item' && entry.row.fading) return { state: t('liveWork.ended'), span: '' }
  const live = liveOf(entry)
  return {
    state: doing(t, live, rowStatus(entry, words.turns)),
    span: spanSince(t, live.since, now),
  }
}

/** What a row draws beside its title. A stale list keeps a row's number and drops its activity. */
export function rowLine(
  words: Words,
  entry: LiveEntry,
  now: number,
  { lines, stale = false }: { lines: 1 | 2; stale?: boolean },
): RowLine {
  const { t } = words
  const number = entry.kind === 'item' ? rowNumber(entry.row.reference) : ''
  const place = stale && lines === 2 ? '' : context(entry)
  const { state, span } =
    stale && lines === 2
      ? { state: t('liveWork.stale'), span: '' }
      : drawnState(words, entry, now, lines)
  const counted = stale || (entry.kind === 'item' && entry.row.is_terminal && lines === 1)
  const agents = counted ? '' : agentsOf(t, entry)
  return {
    agents: agents ? liveOf(entry).agents : 0,
    number,
    place,
    span,
    state,
    whole: [number, state, span, agents, place].filter(Boolean).join(' · '),
  }
}

/** Only the drawn row separates the session id from its title with a decorative dot. */
export function rowTitle(t: Words['t'], entry: LiveEntry, separator = ', '): string {
  if (entry.kind === 'item') return entry.row.title
  const title = entry.session.title ?? (entry.session.folder || t('liveWork.unnamed'))
  return entry.identity ? `${entry.identity}${separator}${title}` : title
}

/** What the row is, and where it belongs. */
function subject(words: Words, entry: LiveEntry): string {
  const { t } = words
  if (entry.kind === 'item') {
    const { reference, title } = entry.row
    const own = `${reference} ${title}`
    return entry.goal ? `${own}, ${t('liveWork.partOf', { title: entry.goal })}` : own
  }
  const { folder, title } = entry.session
  if (title !== null && folder) return t('liveWork.sessionIn', { name: rowTitle(t, entry), folder })
  if (title !== null || entry.identity) return t('liveWork.session', { name: rowTitle(t, entry) })
  return folder ? t('liveWork.sessionAt', { folder }) : t('liveWork.unnamed')
}

/** An item with no live work: pinned and idle, pinned and closed, or gone from the frame. */
function stillState({ stateName, t }: Words, entry: ItemEntry): string {
  const { row } = entry
  if (row.fading) return t('liveWork.ended')
  if (row.is_terminal && row.state === null) return t('liveWork.closed', { state: stateName(row) })
  return row.pinned ? t('liveWork.idle', { state: stateName(row) }) : ''
}

/**
 * What an item says in place of a live state: its words when it has no work moving, or is quiet
 * since a date. Null for a row whose state is its session's own.
 */
function standingWords(words: Words, entry: LiveEntry): string | null {
  const { d, t } = words
  if (entry.kind !== 'item') return null
  const { row } = entry
  if (row.fading || row.state === null) return stillState(words, entry)
  if (row.state === 'quiet' && row.quiet_since)
    return t('liveWork.quiet', { since: d(new Date(row.quiet_since), QUIET_DAY) })
  return null
}

/** The state in words with what it means, and how long. */
function stateSentence(words: Words, entry: LiveEntry, now: number): string {
  const standing = standingWords(words, entry)
  if (standing !== null) return standing
  const { t } = words
  const live = liveOf(entry)
  const sign = rowStatus(entry, words.turns)
  const span = spanSince(t, live.since, now)
  const label = doing(t, live, sign)
  if (sign === 'turnComplete' && span) return t('liveWork.turnCompletedAgo', { span })
  const state = span ? t('liveWork.during', { state: label, span }) : label
  if (sign === 'asks' && live.wait_reason && live.since) {
    const time = words.d(new Date(live.since), noticeTimeFormat)
    return t('liveWork.noticeAt', { state, time })
  }
  return t(`liveWork.means.${sign}`, { state })
}

/**
 * The state a row does not draw, in a short line: its word and how long, or what stands for it.
 * A closed item says its state in its meta already, so it has no line here.
 */
function stateLine(words: Words, entry: LiveEntry, now: number): string {
  const { t } = words
  if (
    entry.kind === 'item' &&
    entry.row.is_terminal &&
    entry.row.state === null &&
    !entry.row.fading
  )
    return ''
  const standing = standingWords(words, entry)
  if (standing !== null) return standing
  const live = liveOf(entry)
  return [doing(t, live, rowStatus(entry, words.turns)), spanSince(t, live.since, now)]
    .filter(Boolean)
    .join(' · ')
}

/** How many agents are on a row, in words; none for a row the frame dropped. */
function agentsOf(t: Words['t'], entry: LiveEntry): string {
  const live = liveOf(entry)
  const fading = entry.kind === 'item' && entry.row.fading
  return live.agents > 0 && !fading ? t('liveWork.agents', { count: live.agents }, live.agents) : ''
}

/**
 * What a row does not draw, in short lines, for its hint: a one-line row's state with how long,
 * and a session's folder, which its one line leaves out. A two-line row draws its state, how
 * long and where it belongs under the title, so it leaves nothing out. The title has its own
 * hint while the row cuts it, and the agents are a count on the row already.
 */
export function rowHidden(words: Words, entry: LiveEntry, now: number, lines: 1 | 2): string {
  if (lines === 2) return ''
  const folder = entry.kind === 'session' ? context(entry) : ''
  return [folder, stateLine(words, entry, now)].filter(Boolean).join('\n')
}

/**
 * The whole row in a sentence: what it is and where it belongs, then the state with what it
 * means and how long, then the agents on it. It is the row's accessible name.
 */
export function rowSentence(words: Words, entry: LiveEntry, now: number, stale = false): string {
  const name = subject(words, entry)
  const state = stale
    ? words.t('liveWork.stale')
    : [stateSentence(words, entry, now), agentsOf(words.t, entry)].filter(Boolean).join(', ')
  return state ? `${name}: ${state}` : name
}

/** A single fold keeps its place and explains why its rows have been quiet for hours. */
export function longFoldLabel(t: Words['t'], entries: readonly LiveEntry[], turns: TurnReads) {
  const counts = { asks: 0, turnComplete: 0, waiting: 0 }
  for (const entry of entries) {
    const status = rowStatus(entry, turns)
    if (status === 'asks' || status === 'turnComplete' || status === 'waiting') counts[status] += 1
  }
  const named = Object.entries(counts).flatMap(([status, count]) =>
    count ? [t(`liveWork.long.${status}`, { count }, count)] : [],
  )
  return t('liveWork.longMore', { groups: named.join(' · ') })
}
