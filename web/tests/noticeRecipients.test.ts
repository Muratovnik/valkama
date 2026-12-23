/**
 * Whom a text was meant for and nothing confirms: the rule of `docs/guides/client-hooks.md`,
 * "Telling the agent what a person did". An entry meant for nobody has to stay silent, or a
 * missing confirmation could not be told from it.
 */
import { describe, expect, it } from 'vitest'

import {
  unconfirmedAsker,
  unconfirmedMention,
  unconfirmedRecipients,
} from '@/entities/work-item/utils/noticeRecipients.ts'

import type { NoticeReceipt, WorkItem } from '@/shared/api/planningModel.ts'

import { workItemFixture } from './fixtures/workItem.ts'

const SESSION = '0a1b2c3d-1111-4222-8333-444455556666'
const held: WorkItem = {
  ...workItemFixture('Rollout', 3),
  claim: {
    holder: `claude (session ${SESSION})`,
    state: 'live',
    session_id: SESSION,
    agent_id: null,
    source: 'claude-hook',
    acquired_at: '2024-01-05T10:00:00Z',
    last_seen: '2024-01-05T12:00:00Z',
    expires_at: null,
  },
}
const holder = { reference: 'QA-320', name: 'claude', session: SESSION, replied: false }
const receipt: NoticeReceipt = {
  state: 'queued',
  client: 'claude',
  session: SESSION,
  agent: null,
  reference: 'QA-320',
  at: '2024-01-05T11:00:02Z',
}
const said = { at: '2024-01-05T11:00:00Z', by_person: true, mentions: [] }

describe('an entry on a held task', () => {
  it('names the holder of a person’s comment until any receipt names that session', () => {
    expect(unconfirmedRecipients(held, said)).toEqual([holder])
    expect(unconfirmedRecipients(held, { ...said, delivery: [receipt] })).toEqual([])
    const other = { ...receipt, session: 'somebody-else' }
    expect(unconfirmedRecipients(held, { ...said, delivery: [other] })).toEqual([holder])
  })

  it('keeps the agent’s reply apart from a confirmation', () => {
    const reply = {
      ...said,
      by_person: false,
      author_session: { client: 'claude', session_id: SESSION },
    }
    expect(unconfirmedRecipients(held, said, [reply])).toEqual([{ ...holder, replied: true }])
    expect(unconfirmedRecipients(held, said, [{ ...reply, author_session: null }])).toEqual([
      holder,
    ])
  })

  it('names nobody where nobody was addressed', () => {
    const note = { ...said, by_person: false }
    expect(unconfirmedRecipients(held, note)).toEqual([])
    expect(unconfirmedRecipients({ ...held, claim: null }, said)).toEqual([])
    expect(unconfirmedRecipients({ ...held, open: false }, said)).toEqual([])
    // Written before the session took the task.
    expect(unconfirmedRecipients(held, { ...said, at: '2024-01-05T09:00:00Z' })).toEqual([])
  })

  it('reads a comment of the very second of the claim as written under it', () => {
    const claim = held.claim && { ...held.claim, acquired_at: '2024-01-05T11:00:00.607Z' }
    expect(unconfirmedRecipients({ ...held, claim }, said)).toEqual([holder])
  })

  it('counts another session’s comment that waits for a reply, and not the holder’s own', () => {
    const asked = { ...said, by_person: false, awaits_reply: true as const }
    expect(unconfirmedRecipients(held, asked)).toEqual([holder])
    const own = { client: 'claude', session_id: SESSION }
    expect(unconfirmedRecipients(held, { ...asked, author_session: own })).toEqual([])
  })

  it('names each task of the text that no receipt names', () => {
    const entry = {
      ...said,
      mentions: ['QA-7', 'QA-8'],
      delivery: [{ ...receipt, reference: 'QA-7' }],
    }
    expect(unconfirmedRecipients(held, entry)).toEqual([
      { reference: 'QA-8', name: '', session: '', replied: false },
    ])
  })
})

it('reads a mention by a person as meant for the holder of the task it names', () => {
  const line = { at: said.at, byPerson: true }
  expect(unconfirmedMention(held, line)).toEqual([holder])
  expect(unconfirmedMention(held, { ...line, delivery: [receipt] })).toEqual([])
  expect(unconfirmedMention(held, { ...line, byPerson: false })).toEqual([])
})

it('reads an answer as meant for the session that asked', () => {
  const answered = {
    author_session: { client: 'claude', session_id: SESSION },
    by_person: true,
    reference: 'QA-320',
  }
  expect(unconfirmedAsker(answered)).toEqual([holder])
  expect(unconfirmedAsker({ ...answered, delivery: [receipt] })).toEqual([])
  expect(unconfirmedAsker({ ...answered, author_session: null })).toEqual([])
  expect(unconfirmedAsker({ ...answered, by_person: null })).toEqual([])
})
