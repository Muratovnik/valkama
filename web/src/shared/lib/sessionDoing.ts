/**
 * What a session does now, by one rule for every place that says it: the left panel's row, the
 * sign before a conversation's name, its card and the line under its log. Its own turn speaks
 * first. A turn that is over while its agents work on is work still, and says that they work;
 * where no turn of it is known, the frame's own records of it do. Null is nothing known.
 */
import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import type { LiveState, WaitReason } from '@/shared/api/liveWorkModel.ts'
import type { LiveSign } from '@/shared/lib/liveSign.ts'

/** `turnComplete` is confirmed by the session's own turn; `waiting` is no sign of work without it. */
export type DoingState = 'agents' | 'asks' | 'turnComplete' | 'waiting' | 'working'

export interface SessionDoing {
  /** Its agents at work now. */
  agents: number
  since: string | null
  state: DoingState
  reason?: WaitReason
}

/** A record of the frame that a session stands behind: a row, or a session on no row. */
interface Live {
  agents: number
  asks: boolean
  since: string | null
  state: LiveState | null
  wait_reason?: WaitReason
}
type Turn = NonNullable<LiveFrame['turns']>[string]
type Translate = (key: string, values?: Record<string, unknown>, plural?: number) => string

/** What the records say where no turn of the session is known. */
function byRecords(lives: readonly Live[], agents: number): SessionDoing | null {
  const of = (state: LiveState) => lives.find((live) => live.state === state)
  const working = of('working')
  if (working) return { state: 'working', since: working.since, agents }
  const still = of('waiting') ?? of('held')
  return still ? { state: 'waiting', since: still.since, agents } : null
}

export function sessionDoing(lives: readonly Live[], turn: Turn | undefined): SessionDoing | null {
  const agents = lives.reduce((sum, live) => sum + live.agents, 0)
  if (turn?.state === 'working') return { state: 'working', since: turn.since, agents }
  if (turn?.wait_reason)
    return { state: 'asks', since: turn.since, reason: turn.wait_reason, agents }
  const asking = lives.find((live) => live.asks)
  if (asking) return { state: 'asks', since: asking.since, reason: asking.wait_reason, agents }
  if (!turn) return byRecords(lives, agents)
  return { state: agents ? 'agents' : 'turnComplete', since: turn.since, agents }
}

/** The sign of it (`SessionSign`). Work of the agents is work. */
export function doingSign(state: DoingState): LiveSign {
  if (state === 'agents') return 'working'
  return state === 'turnComplete' ? 'waiting' : state
}

/** It in words, through a component's own `t`. */
export function doingWords(t: Translate, { agents, reason, state }: SessionDoing): string {
  switch (state) {
    case 'agents': {
      return t('liveWork.agentsWork', { count: agents }, agents)
    }
    case 'asks': {
      return reason ? t(`liveWork.waitReason.${reason}`) : t('liveWork.doing.asks')
    }
    case 'waiting': {
      return t('liveWork.doing.waiting')
    }
    default: {
      return t(`liveWork.turn.${state === 'working' ? 'working' : 'waiting'}`)
    }
  }
}

/** The same of one session of the whole frame. */
export function doingIn(frame: LiveFrame, session: string): SessionDoing | null {
  const lives: Live[] = frame.elsewhere.filter((live) => live.session === session)
  for (const { rows, sessions } of frame.spaces) {
    lives.push(
      ...rows.filter((row) => row.executor?.session === session),
      ...sessions.filter((live) => live.session === session),
    )
  }
  return sessionDoing(lives, frame.turns?.[session])
}
