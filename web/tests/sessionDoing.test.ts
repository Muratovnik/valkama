import { expect, it } from 'vitest'

import type { LiveFrame, SessionTurn } from '@/shared/api/liveFrameModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { doingIn, doingSign, doingWords } from '@/shared/lib/sessionDoing.ts'

import { liveFrame, liveRow, liveSession, liveSpace } from './support/liveFrame.ts'

const ONE = 'one'
const since = '2026-11-01T09:00:00Z'
const later = '2026-11-01T09:20:00Z'
const over: SessionTurn = { state: 'waiting', since: later }
const { t } = createAppI18n('ru').global

function doing(frame: LiveFrame, turn?: SessionTurn) {
  const now = doingIn(turn ? { ...frame, turns: { [ONE]: turn } } : frame, ONE)
  return now && [now.state, doingSign(now.state), doingWords(t, now), now.since]
}
const held = (fields: Parameters<typeof liveRow>[1]) =>
  liveFrame([
    liveSpace('MAIN', [
      liveRow('MAIN-1', { since, executor: liveSession(ONE).executor, ...fields }),
      liveRow('MAIN-2', { state: 'working', since, executor: liveSession('two').executor }),
    ]),
  ])

it('takes the session’s own turn before what its records say', () => {
  const row = held({ state: 'waiting' })
  expect(doing(row, { state: 'working', since: later })).toEqual([
    'working',
    'working',
    'Выполняет запрос',
    later,
  ])
  expect(doing(row, { ...over, wait_reason: 'permission' })).toEqual([
    'asks',
    'asks',
    'ждёт разрешения',
    later,
  ])
  expect(doing(row, over)).toEqual(['turnComplete', 'waiting', 'Ход завершён', later])
})

it('says that the agents work on where the turn of the session is over', () => {
  expect(doing(held({ state: 'working', agents: 3 }), over)).toEqual([
    'agents',
    'working',
    'работают 3\u{A0}агента',
    later,
  ])
})

it('falls back to the records where no turn is known, and doubts a session that waits', () => {
  expect(doing(held({ state: 'working' }))).toEqual([
    'working',
    'working',
    'Выполняет запрос',
    since,
  ])
  expect(doing(held({ state: 'held' }))).toEqual([
    'waiting',
    'waiting',
    'нет признаков работы',
    since,
  ])
  expect(doing(liveFrame([], [liveSession(ONE)]))).toEqual([
    'waiting',
    'waiting',
    'нет признаков работы',
    since,
  ])
  expect(doing(liveFrame([], [liveSession(ONE, { asks: true })]))).toEqual([
    'asks',
    'asks',
    'нужно участие',
    since,
  ])
})

it('knows nothing of a session the frame does not hold, nor of one long silent', () => {
  expect(doing(liveFrame([], [liveSession('two')]))).toBeNull()
  expect(doing(held({ state: 'quiet', quiet_since: since }))).toBeNull()
})
